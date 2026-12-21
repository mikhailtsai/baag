import type { Project } from './workflow.ts'
import type { Item } from './graph.ts'

// The original storage format used arrays of full graphs. Keep snapshot order
// but store identical revisions and long text blocks only once per project.
type Entry = Omit<Item, 'text' | 'notes'> & {
  text: number
  notes?: { title: string; source: string; text: number }[]
}
export function pack(project: Project) {
  const bank: Entry[] = []
  const blocks: string[] = []
  const tokens = new Map<string, number>()
  const refs = new Map<Item, number>()
  const values = new Map<string, number>()
  function block(text: string) {
    const found = tokens.get(text)
    if (found !== undefined) return found
    const key = blocks.length
    blocks.push(text)
    tokens.set(text, key)
    return key
  }
  function index(n: Item) {
    const existing = refs.get(n)
    if (existing !== undefined) return existing
    const { text, notes, ...meta } = n
    const entry: Entry = { ...meta, text: block(text) }
    if (notes) entry.notes = notes.map((note) => ({ ...note, text: block(note.text) }))
    const key = JSON.stringify(entry)
    let i = values.get(key)
    if (i === undefined) {
      i = bank.length
      bank.push(entry)
      values.set(key, i)
    }
    refs.set(n, i)
    return i
  }
  return {
    ...project,
    bank,
    blocks,
    branches: project.branches.map((b) => ({
      ...b,
      versions: b.versions.map((v) => ({ ...v, graph: v.graph.map(index) })),
    })),
    candidates: project.candidates.map((c) => ({ ...c, graph: c.graph.map(index) })),
  }
}
export type Packed = ReturnType<typeof pack>
export function unpack(stored: Project | Packed): Project {
  if (!('bank' in stored)) return stored
  const { bank, blocks, branches, candidates, ...p } = stored
  function block(i: number) {
    const text = blocks[i]
    if (text === undefined) throw Error('Отсутствует блок текста ' + i)
    return text
  }
  const entries = bank.map(({ text, notes, ...meta }) => {
    const n: Item = { ...meta, text: block(text) }
    if (notes) n.notes = notes.map((note) => ({ ...note, text: block(note.text) }))
    return n
  })
  const read = (i: number) => {
    const item = entries[i]
    if (!item) throw Error('Отсутствует ревизия элемента ' + i)
    return item
  }
  return {
    ...p,
    branches: branches.map((b) => ({
      ...b,
      versions: b.versions.map((v) => ({ ...v, graph: v.graph.map(read) })),
    })),
    candidates: candidates.map((c) => ({ ...c, graph: c.graph.map(read) })),
  }
}
