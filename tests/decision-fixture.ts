import { routing, updatePlatform } from '../src/providers.ts'
import { type Store } from '../src/store.ts'
import type { batch } from '../src/inspection.ts'

export const owner = { user: 'owner', name: 'Sam', channel: 'web', role: 'owner' } as const
export const decision = { provider: 'jev', model: 'jev-latest' }
export const draft = { provider: 'opencode', model: 'deepseek-v4.1-flash' }

export function assign(store: Store, admin: string = owner.user) {
  function change(op: object) {
    updatePlatform(store, { ...owner, user: admin }, { ...op, revision: routing(store).revision })
  }
  for (const [job, model] of Object.entries({ decision, draft })) {
    change({ op: 'connect', provider: model.provider, secret: 'fixture-only' })
    change({ op: 'assign', job, choice: { ...model, effort: 'auto' } })
  }
  return change
}

// Deliberately return contradictions, warnings and a reason to try a prototype.
// Browser tests check handling and visibility, never the quality of a live model.
export function simulated(questions: ReturnType<typeof batch>['questions']) {
  return {
    model: 'jev-test',
    answers: Object.fromEntries(
      Object.entries(questions).map(([k, q]) => {
        const names = Object.keys(q.criteria)
        const choice = names.includes('missing') ? 'missing' : names[0]
        return [
          k,
          {
            type: 'choice',
            choice,
            probabilities: Object.fromEntries(names.map((v) => [v, v === choice ? 1 : 0])),
          },
        ]
      }),
    ),
  }
}
