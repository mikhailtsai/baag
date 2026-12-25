import { z } from 'zod'
import { ensure, title, uid } from './graph.ts'
import { maxTransferBytes } from './limits.ts'
import { carried, releaseGraph, type Project } from './workflow.ts'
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
  const open = carried(p).map(({ item, body }) => ({ item, body }))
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
        ...(open.length && r.num === p.releases.length ? { questions: open } : {}),
      }
    }),
    drafts: p.branches.flatMap((b) =>
      b.state === 'released'
        ? []
        : [
            {
              name: b.name,
              state: b.state,
              versions: b.versions.map(({ base, time, note, graph, questions }) => ({
                base,
                time,
                note,
                graph,
                questions: questions.map(({ item, body, answer }) => ({ item, body, answer })),
              })),
            },
          ],
    ),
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
    // A question about a planned item is in several places, so there it keeps one ID.
    const ids = new Map<string, string>()
    const identify = <T extends { item: string; body: string }>(questions: T[]) => {
      const times = new Map<string, number>()
      return questions.map((q) => {
        const text = JSON.stringify([q.item, q.body])
        const nth = times.get(text) ?? 0
        times.set(text, nth + 1)
        const key = nth + text
        if (!ids.has(key)) ids.set(key, uid())
        return { ...q, id: ids.get(key)!, author: actor }
      })
    }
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
            questions: identify(r.questions ?? []),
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
