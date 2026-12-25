import { z } from 'zod'
import { ensure, title, uid } from './graph.ts'
import { maxTransferBytes } from './limits.ts'
import { carried, releaseGraph, type Project, type Question } from './workflow.ts'
import { hash, serialize, type Store } from './store.ts'
import { stableJson } from './stable.ts'
import { checkHistory, historySchema, historyContents, type HistoryBundle } from './history.ts'

export function packHistory(data: HistoryBundle['contents']): HistoryBundle {
  const contents = historyContents.parse(data)
  serialize(contents, maxTransferBytes, 'Transfer size exceeded')
  return { contents, digest: hash(stableJson(contents)) }
}
export function verifyHistory(history: HistoryBundle) {
  ensure(hash(stableJson(history.contents)) === history.digest, 'File integrity check failed')
  checkHistory(history.contents)
}

export const importRequest = z.object({ name: title, history: historySchema }).strict()
export function historyBundle(p: Project) {
  // Only a question that is in several places needs a number, so a file without
  // such questions is the same as before.
  const open = carried(p)
  const drafts = p.branches.filter((b) => b.state !== 'released')
  const places = new Map<string, number>()
  for (const list of [open, ...drafts.map((b) => b.versions.flatMap((v) => v.questions))])
    for (const id of new Set(list.map((q) => q.id))) places.set(id, (places.get(id) ?? 0) + 1)
  const numbers = new Map(
    [...places].flatMap(([id, n]) => (n > 1 ? [id] : [])).map((id, i) => [id, i + 1]),
  )
  const number = (q: Question) => (numbers.has(q.id) ? { shared: numbers.get(q.id)! } : {})
  return packHistory({
    format: 'baag-history-1',
    language: p.language ?? 'ru',
    releases: p.releases.map((r) => {
      const candidate = p.candidates.find((c) => c.id === r.candidate)!
      return {
        number: r.num,
        ...(candidate.num !== r.num ? { candidateNumber: candidate.num } : {}),
        name: candidate.name,
        time: r.time,
        graph: releaseGraph(p, r.num),
        ...(candidate.presentation ? { presentation: candidate.presentation } : {}),
        ...(open.length && r.num === p.releases.length
          ? { questions: open.map((q) => ({ item: q.item, body: q.body, ...number(q) })) }
          : {}),
      }
    }),
    drafts: drafts.map((b) => ({
      name: b.name,
      state: b.state as 'open' | 'archived',
      versions: b.versions.map(({ base, time, note, graph, questions }) => ({
        base,
        time,
        note,
        graph,
        questions: questions.map((q) => ({
          item: q.item,
          body: q.body,
          answer: q.answer,
          ...number(q),
        })),
      })),
    })),
  })
}
// A checksum detects corruption, not authorship. Preserve historical releases
// as imported records only. They cannot authorize any work on this installation.
export function importHistory(store: Store, user: string, input: unknown) {
  const {
    name,
    history: { contents: c, digest },
  } = importRequest.parse(input)
  verifyHistory({ contents: c, digest })
  const actor = c.language === 'ru' ? 'Архив другой установки' : 'Imported history'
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
    const identify = <T extends { shared?: number }>(questions: T[]) =>
      questions.map(({ shared, ...q }) => {
        if (shared && !ids.has(shared)) ids.set(shared, uid())
        return { ...q, id: shared ? ids.get(shared)! : uid(), author: actor }
      })
    const p: Project = {
      id: uid(),
      name,
      language: c.language,
      importedThrough: c.releases.length,
      candidates: [],
      branches: [],
      releases: [],
      events: [{ actor, what: actor, time: Date.now() }],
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
            author: actor,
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
        author: actor,
        time: r.time,
        stale: false,
        published: r.number,
        ...(r.presentation ? { presentation: r.presentation } : {}),
        review: 1,
      })
      p.releases.push({
        num: r.number,
        imported: true,
        candidate: cid,
        mode: 'spec',
        time: r.time,
        owner: actor,
        intent: uid(),
        ...(questions.length ? { questions } : {}),
      })
    }
    for (const b of c.drafts) {
      p.branches.push({
        id: uid(),
        name: b.name,
        state: b.state,
        base: b.versions.at(-1)!.base,
        versions: b.versions.map((v) => ({
          ...v,
          author: actor,
          questions: identify(v.questions).map((q) => ({
            ...q,
            ...(q.answer ? { answeredBy: actor } : {}),
          })),
        })),
      })
    }
    store.save(p)
    store.run('INSERT INTO members VALUES(?,?,?)', p.id, user, 'owner')
    store.run('INSERT INTO imports VALUES(?,?,?)', user, digest, p.id)
    return { id: p.id, repeated: false }
  })
}
