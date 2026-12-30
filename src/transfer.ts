import { z } from 'zod'
import { marksOf } from './development.ts'
import { ensure, title, uid } from './graph.ts'
import { maxTransferBytes, reservedBytes } from './limits.ts'
import {
  complete,
  languageOf,
  releaseGraph,
  type Project,
  type Question,
  type Revision,
} from './workflow.ts'
import { hash, refuseSecret, serialize, type Store } from './store.ts'
import { stableJson } from './stable.ts'
import {
  checkHistory,
  historyContents,
  type HistoryBundle,
  type Left,
  openHistory,
  packContents,
} from './history.ts'

export function packHistory(data: HistoryBundle['contents']): HistoryBundle {
  const contents = historyContents.parse(data)
  serialize(contents, maxTransferBytes, 'Transfer size exceeded')
  return { contents, digest: hash(stableJson(contents)) }
}
// Reads a file of either format, as an object with its contents and digest.
export function verifyHistory(history: unknown) {
  const { contents, digest, left, seal, signed } = openHistory(history)
  ensure(
    hash(stableJson(signed)) === digest && (!seal || seal === sealOf(digest, left)),
    'File integrity check failed',
  )
  checkHistory(contents)
  // Without a seal nobody knows whether these numbers are right.
  return { contents, digest, left: seal ? left : undefined }
}

export const importRequest = z.object({ name: title, history: z.unknown() }).strict()
// What the owner downloads. It is never larger than the project.
export function historyFile(p: Project) {
  const contents = packContents(contentsOf(p, true))
  serialize(contents, maxTransferBytes, 'Transfer size exceeded')
  const digest = hash(stableJson(contents))
  const left = leftOut(p)
  return { contents, digest, left, seal: sealOf(digest, left) }
}
// The digest names the history, so that the same one is known again. What was left out can
// differ, and the seal covers both.
const sealOf = (digest: string, left?: Left) => hash(stableJson({ digest, left }))
// What the file leaves out, so that nobody takes it for everything. Accounts, connections and
// results of checks are never in it.
function leftOut(p: Project): Left {
  const released = p.branches.filter((b) => b.state === 'released')
  const work = Object.values(p.development ?? {})
  const sum = (counts: number[]) => counts.reduce((a, b) => a + b, 0)
  const all = {
    // A release is there as one version, however it came about.
    revisions: Math.max(0, sum(released.map((b) => b.versions.length)) - p.releases.length),
    candidates: p.candidates.length - p.releases.length,
    discussions: p.discussions?.length ?? 0,
    events: p.events.length,
    tasks: sum(work.map((d) => d.tasks.length)),
    // With their notes, times and people. Only the marks go along.
    sendings: sum(work.map((d) => (d.earlier?.length ?? 0) + (d.sent ? 1 : 0))),
    findings: sum(work.map((d) => d.findings?.length ?? 0)),
    blocks: sum(work.map((d) => d.blocks.length)),
    schemes: sum(work.map((d) => Number(!!d.scheme))),
    runs: sum(work.map((d) => d.runs?.length ?? 0)),
    reviews: p.specReviews?.length ?? 0,
  }
  return Object.fromEntries(Object.entries(all).filter(([, n]) => n > 0))
}
// The whole specification again for each version, as earlier files have it.
export const historyBundle = (p: Project) => packHistory(contentsOf(p))
function contentsOf(p: Project, people = false): HistoryBundle['contents'] {
  const numbered = new Map<string, number>()
  // A name never leaves the installation. The same number is the same person.
  const by = <K extends string>(key: K, name: string | undefined) => {
    if (!people || !name) return {}
    if (!numbered.has(name)) numbered.set(name, numbered.size + 1)
    return { [key]: numbered.get(name)! } as Record<K, number>
  }
  // A question that is in several releases or drafts gets a number. Within a draft
  // its place in the list is enough, so a file without such questions is the same
  // as before.
  const drafts = p.branches.filter((b) => b.state !== 'released')
  const places = new Map<string, number>()
  for (const list of [
    ...p.releases.map((r) => r.questions ?? []),
    ...drafts.map((b) => b.versions.flatMap((v) => v.questions)),
  ])
    for (const id of new Set(list.map((q) => q.id))) places.set(id, (places.get(id) ?? 0) + 1)
  const numbers = new Map(
    [...places].flatMap(([id, n]) => (n > 1 ? [id] : [])).map((id, i) => [id, i + 1]),
  )
  const asked = (questions: Question[]) =>
    questions.map(({ id, item, body, answer, author, answeredBy }) => ({
      item,
      body,
      ...(answer ? { answer } : {}),
      ...(numbers.has(id) ? { shared: numbers.get(id)! } : {}),
      ...by('author', author),
      ...by('answeredBy', answeredBy),
    }))
  return {
    format: 'baag-history-1',
    language: languageOf(p),
    releases: p.releases.map((r) => {
      const candidate = p.candidates.find((c) => c.id === r.candidate)!
      const marks = marksOf(p, r.num)
      return {
        number: r.num,
        ...(candidate.num !== r.num ? { candidateNumber: candidate.num } : {}),
        name: candidate.name,
        ...(r.rework ? { rework: true as const } : {}),
        ...(languageOf(p, r.num) !== languageOf(p) ? { language: languageOf(p, r.num) } : {}),
        time: r.time,
        graph: releaseGraph(p, r.num),
        ...by('author', candidate.author),
        ...by('owner', r.owner),
        ...(candidate.presentation ? { presentation: candidate.presentation } : {}),
        ...(r.questions?.length ? { questions: asked(r.questions) } : {}),
        ...(marks.length ? { marks } : {}),
      }
    }),
    drafts: drafts.map((b) => ({
      name: b.name,
      state: b.state as 'open' | 'archived',
      versions: b.versions.map(({ base, time, note, graph, questions, author }) => ({
        base,
        time,
        note,
        graph,
        questions: asked(questions),
        ...by('author', author),
      })),
    })),
  }
}
const lost: Record<keyof Left, [string, string]> = {
  revisions: ['earlier versions of released drafts', 'прежние версии выпущенных черновиков'],
  candidates: ['candidates without a release', 'кандидаты без релиза'],
  discussions: ['discussions', 'обсуждения'],
  events: ['entries of the activity', 'записи истории действий'],
  tasks: ['tasks', 'задачи'],
  sendings: ['sendings to development', 'отправки в разработку'],
  findings: ['findings', 'замечания проверок'],
  blocks: ['blocks', 'блокировки'],
  schemes: ['schemes of the work', 'схемы работы'],
  runs: ['runs', 'запуски'],
  reviews: ['reviews by the executor', 'ревью исполнителя'],
}
function missing(left: Left | undefined, ru: boolean) {
  const all = Object.entries(left ?? {}).map(
    ([name, n]) => `${lost[name as keyof Left][ru ? 1 : 0]}: ${n}`,
  )
  return all.length ? (ru ? '. Не перенесено: ' : '. Left out: ') + all.join(', ') : ''
}
// A checksum detects corruption, not authorship. Preserve historical releases
// as imported records only. They cannot authorize any work on this installation.
export function importHistory(store: Store, user: string, input: unknown) {
  const { name, history } = importRequest.parse(input)
  const { contents: c, digest, left } = verifyHistory(history)
  // As it was sent, because each version written out can be far longer.
  refuseSecret(input)
  const actor = c.language === 'ru' ? 'Архив другой установки' : 'Imported history'
  // Whoever it was there has no rights here, only a number.
  const person = (n?: number) =>
    n ? `${actor} · ${c.language === 'ru' ? 'автор' : 'author'} ${n}` : actor
  return store.tx(() => {
    const existing = store.get<{ project: string }>(
      'SELECT project FROM imports WHERE user=? AND digest=?',
      user,
      digest,
    )
    if (existing) {
      const access = store.agent(existing.project, user)
      ensure(access.role === 'owner', 'Owner only', 403)
      return { id: existing.project, repeated: true }
    }
    const ids = new Map<number, string>()
    // Drafts only add questions at the end, so the same text at the same place of
    // the version before is the same question.
    type Asked = HistoryBundle['contents']['drafts'][number]['versions'][number]['questions'][number]
    const identify = (questions: Asked[], before: Question[] = []) =>
      questions.map(({ shared, author, answeredBy, ...q }, i): Question => {
        const old = before[i]
        const same = old?.item === q.item && old.body === q.body
        if (shared && !ids.has(shared)) ids.set(shared, uid())
        const id = shared ? ids.get(shared)! : same ? old.id : uid()
        return {
          ...q,
          id,
          author: person(author),
          ...(q.answer ? { answeredBy: person(answeredBy) } : {}),
        }
      })
    const p: Project = {
      id: uid(),
      name,
      language: c.language,
      importedThrough: c.releases.length,
      candidates: [],
      branches: [],
      releases: [],
      events: [{ actor, what: actor + missing(left, c.language === 'ru'), time: Date.now() }],
    }
    for (const [i, r] of c.releases.entries()) {
      const bid = uid(),
        cid = uid()
      const questions = identify(r.questions ?? [])
      p.branches.push({
        id: bid,
        name: r.name,
        state: 'released',
        base: i,
        versions: [
          {
            graph: r.graph,
            base: i,
            time: r.time,
            author: person(r.author),
            note: actor,
            questions,
          },
        ],
      })
      p.candidates.push({
        id: cid,
        num: r.candidateNumber ?? r.number,
        base: i,
        refs: [{ id: bid, rev: 1 }],
        name: r.name,
        graph: r.graph,
        issues: [],
        author: person(r.author),
        time: r.time,
        stale: false,
        published: r.number,
        ...(r.presentation ? { presentation: r.presentation } : {}),
        review: 1,
      })
      p.releases.push({
        num: r.number,
        imported: true,
        ...(r.rework ? { rework: true as const } : {}),
        ...(r.language ? { language: r.language } : {}),
        candidate: cid,
        mode: 'spec',
        time: r.time,
        owner: person(r.owner),
        intent: uid(),
        ...(questions.length ? { questions } : {}),
        ...(r.marks ? { marks: r.marks } : {}),
      })
    }
    for (const b of c.drafts) {
      const versions: Revision[] = []
      for (const { author, ...v } of b.versions)
        versions.push({
          ...v,
          author: person(author),
          questions: identify(v.questions, versions.at(-1)?.questions),
        })
      // The file may come from elsewhere, so the draft shows what its release left open.
      versions.push(complete(p, versions.pop()!))
      p.branches.push({ id: uid(), name: b.name, state: b.state, base: versions.at(-1)!.base, versions })
    }
    // It was within the limit where it comes from, and has new IDs here.
    store.save(p, store.projectBytes + reservedBytes)
    store.run('INSERT INTO members VALUES(?,?,?)', p.id, user, 'owner')
    store.run('INSERT INTO imports VALUES(?,?,?)', user, digest, p.id)
    return { id: p.id, repeated: false }
  })
}
