import { routing, updatePlatform } from '../src/providers.ts'
import { type Store } from '../src/store.ts'
import type { batch } from '../src/inspection.ts'

export const owner = { user: 'owner', name: 'Sam', channel: 'web', role: 'owner' } as const
export const decision = { provider: 'jev', model: 'jev-1.16.0' }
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

// Finds a problem in every question unless told otherwise. Tests with it check handling
// and visibility, never the quality of a live model.
export function simulated(
  questions: ReturnType<typeof batch>['questions'],
  found: (key: string, verdict: 'conflict' | 'missing') => boolean = () => true,
) {
  return {
    model: 'jev-test',
    answers: Object.fromEntries(
      Object.entries(questions).map(([key, q]) => {
        const names = Object.keys(q.criteria)
        const alarm = ['missing', 'true'].find((n) => names.includes(n)) ?? names[0]
        const yes = found(key.split('_')[0], alarm === 'missing' ? 'missing' : 'conflict')
        const choice = yes ? alarm : names.find((n) => n !== alarm)!
        const probabilities = Object.fromEntries(names.map((n) => [n, n === choice ? 1 : 0]))
        return [
          key,
          q.type === 'noul'
            ? { type: 'noul' as const, noul: yes ? 1 : 0 }
            : { type: 'choice' as const, choice, probabilities },
        ]
      }),
    ),
  }
}
