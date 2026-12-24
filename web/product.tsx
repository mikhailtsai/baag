import { AlertTriangle, CheckCircle2, ChevronRight, History } from 'lucide-react'
import type { ProductState } from '../src/product.ts'
import type { Graph } from '../src/graph.ts'
import { when } from './api.ts'
import { msg } from './i18n.ts'
import { Rows, Tag } from './ui.tsx'
import './product.css'

export type States = Map<string, ProductState>
const titles = {
  matches: 'Compared with the product. It works as described',
  differs: 'The product works differently',
  changed: 'The description changed after it was compared with the product',
} as const
const origin = (s: ProductState) => [s.version, s.author, when(s.time)].join(' · ')

// What somebody stated about the running product. Without a statement nothing
// is shown, because an unchecked item is the normal case.
export function ProductNote({ state }: { state?: ProductState }) {
  if (!state) return null
  const Icon = { matches: CheckCircle2, differs: AlertTriangle, changed: History }[state.state]
  return (
    <div className={'productNote ' + state.state}>
      <Icon />
      <div>
        <strong>{msg(titles[state.state])}</strong>
        {state.note && <p>{state.note}</p>}
        <small>{origin(state)}</small>
        {!!state.places?.length && <small className="places">{state.places.join(', ')}</small>}
      </div>
    </div>
  )
}

export function Differences({
  graph,
  states,
  pick,
}: {
  graph: Graph
  states: States
  pick: (id: string) => void
}) {
  const having = (state: ProductState['state']) => graph.filter((n) => states.get(n.id)?.state === state)
  const lists = [
    { state: 'differs', items: having('differs') },
    { state: 'changed', items: having('changed') },
  ] as const
  if (!lists.some((l) => l.items.length)) return null
  return (
    <div className="stack missing">
      {lists.map(
        ({ state, items }) =>
          items.length > 0 && (
            <details key={state} open={state === 'differs'}>
              <summary>
                {msg(titles[state])} · {items.length}
              </summary>
              <Rows items={items}>
                {(n) => {
                  const found = states.get(n.id)!
                  return (
                    <button type="button" className="gap" key={n.id} onClick={() => pick(n.id)}>
                      <Tag kind={n.kind} iconOnly />
                      <span>
                        {n.title}
                        {found.note && <span className="productReason">{found.note}</span>}
                        <small>{origin(found)}</small>
                      </span>
                      <ChevronRight />
                    </button>
                  )
                }}
              </Rows>
            </details>
          ),
      )}
      <small>
        {msg(
          'A difference does not block a release. Decide whether the description or the product is right.',
        )}
      </small>
    </div>
  )
}
