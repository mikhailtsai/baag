import type { Project } from './workflow.ts'
import type { Item } from './graph.ts'

// The original storage format used arrays of full graphs. Keep snapshot order
// but store identical revisions and long text blocks only once per project.
export type Entry = Omit<Item, 'text' | 'notes'> & {
  text: number
  notes?: { title: string; source: string; text: number }[]
}
// Each revision of an item and each text once. `index` gives the place of a revision.
export function collect() {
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
  return { bank, blocks, index }
}
export function pack(project: Project) {
  const { bank, blocks, index } = collect()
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
  const read = reader(open(bank, blocks))
  return {
    ...p,
    branches: branches.map((b) => ({
      ...b,
      versions: b.versions.map((v) => ({ ...v, graph: v.graph.map(read) })),
    })),
    candidates: candidates.map((c) => ({ ...c, graph: c.graph.map(read) })),
  }
}
export function open(bank: Entry[], blocks: string[]) {
  function block(i: number) {
    const text = blocks[i]
    if (text === undefined) throw Error('Missing text block ' + i)
    return text
  }
  return bank.map(({ text, notes, ...meta }) => {
    const n: Item = { ...meta, text: block(text) }
    if (notes) n.notes = notes.map((note) => ({ ...note, text: block(note.text) }))
    return n
  })
}
export const reader = (entries: Item[]) => (i: number) => {
  const item = entries[i]
  if (!item) throw Error('Missing item revision ' + i)
  return item
}
