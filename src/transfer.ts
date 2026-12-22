import { z } from 'zod'
import { ensure, graphSchema, id, title, uid, validate } from './graph.ts'
import { languageSchema } from './languages.ts'
import { releaseGraph, type Project } from './workflow.ts'
import { hash, type Store } from './store.ts'
import { stableJson } from './delivery/plan.ts'

const question = z.object({ item: id, body: title, answer: z.string().max(4000).optional() }).strict()
const snapshot = z
  .object({
    base: z.number().int().min(0),
    time: z.number().int().nonnegative(),
    note: title,
    graph: graphSchema,
    questions: z.array(question),
  })
  .strict()
const contents = z
  .object({
    format: z.literal('baag-history-1'),
    language: languageSchema,
    releases: z.array(
      z
        .object({
          number: z.number().int().positive(),
          name: title,
          time: z.number().int().nonnegative(),
          graph: graphSchema,
        })
        .strict(),
    ),
    drafts: z.array(
      z
        .object({ name: title, state: z.enum(['open', 'archived']), versions: z.array(snapshot).min(1) })
        .strict(),
    ),
  })
  .strict()
const bundle = z.object({ contents, digest: z.string().length(64) }).strict()
export const importRequest = z.object({ name: title, history: bundle }).strict()
export function historyBundle(p: Project) {
  const value = contents.parse({
    format: 'baag-history-1',
    language: p.language ?? 'ru',
    releases: p.releases.map((r) => ({
      number: r.num,
      name: p.candidates.find((c) => c.id === r.candidate)!.name,
      time: r.time,
      graph: releaseGraph(p, r.num),
    })),
    drafts: p.branches
      .filter((b) => b.state !== 'released')
      .map((b) => ({
        name: b.name,
        state: b.state,
        versions: b.versions.map(({ base, time, note, graph, questions }) => ({
          base,
          time,
          note,
          graph,
          questions: questions.map(({ item, body, answer }) => ({ item, body, answer })),
        })),
      })),
  })
  ensure(Buffer.byteLength(JSON.stringify(value)) <= 31 * 1024 * 1024, 'Превышен размер переноса', 413)
  return { contents: value, digest: hash(stableJson(value)) }
}
// A checksum detects corruption, not authorship. Preserve historical releases
// as imported records only. They cannot authorize any work on this installation.
export function importHistory(store: Store, user: string, input: unknown) {
  const {
    name,
    history: { contents: c, digest },
  } = importRequest.parse(input)
  ensure(hash(stableJson(c)) === digest, 'Контрольная сумма не совпадает')
  ensure(c.drafts.length + c.releases.length > 0, 'В пакете нет проекта')
  const actor = c.language === 'ru' ? 'Архив другой установки' : 'Imported history'
  return store.tx(() => {
    const existing = store.get<{ project: string }>(
      'SELECT project FROM imports WHERE user=? AND digest=?',
      user,
      digest,
    )
    if (existing) {
      const access = store.agent(existing.project, user)
      ensure(access.role === 'owner', 'Только владелец', 403)
      return { id: existing.project, repeated: true }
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
      ensure(r.number === i + 1 && !validate(r.graph).length, 'Неполная история релизов')
      const bid = uid(),
        cid = uid()
      p.branches.push({
        id: bid,
        name: r.name,
        state: 'released',
        base: i,
        versions: [{ graph: r.graph, base: i, time: r.time, author: actor, note: actor, questions: [] }],
      })
      p.candidates.push({
        id: cid,
        num: r.number,
        base: i,
        refs: [{ id: bid, rev: 1 }],
        name: r.name,
        graph: r.graph,
        issues: [],
        author: actor,
        time: r.time,
        stale: false,
        published: r.number,
        review: 1,
      })
      p.releases.push({
        num: r.number,
        candidate: cid,
        mode: 'spec',
        time: r.time,
        owner: actor,
        intent: uid(),
      })
    }
    for (const b of c.drafts) {
      ensure(
        b.versions.every((v) => v.base <= c.releases.length),
        'Неполная история релизов',
      )
      p.branches.push({
        id: uid(),
        name: b.name,
        state: b.state,
        base: b.versions.at(-1)!.base,
        versions: b.versions.map((v) => ({
          ...v,
          author: actor,
          questions: v.questions.map((q) => ({
            ...q,
            id: uid(),
            author: actor,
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
