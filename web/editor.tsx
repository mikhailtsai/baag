import { msg } from './i18n.ts'
import { useState, useEffect } from 'react'
import { Plus, Trash2, Link2, X } from 'lucide-react'
import {
  type Graph,
  type Item,
  type Band,
  type Kind,
  type Relation,
  kinds,
  uid,
  nodeSchema,
  successors,
  pairRules,
} from '../src/graph.ts'
import { labels, relations } from './terms.ts'
import { Dialog, Message } from './ui.tsx'

const newBand = (): Band => ({ id: uid(), min: null, max: null, lower: true, upper: false, result: '' })
export function Editor({
  graph,
  initial,
  save,
  close,
  error,
  busy,
  from,
}: {
  graph: Graph
  initial?: Item
  save: (n: Item) => void
  close: () => void
  error: string
  busy: boolean
  from?: Item
}) {
  const [n, set] = useState<Item>(
    initial ?? {
      id: uid(),
      kind: graph.length ? 'rule' : 'goal',
      title: '',
      text: '',
      context: '',
      source: '',
      links: from ? [{ type: 'ref', to: from.id }] : [],
    },
  )
  const [validation, invalid] = useState('')
  const update = (delta: Partial<Item>) => set((v) => ({ ...v, ...delta }))
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  function rows(next: Band[]) {
    update({
      table: next.length ? { ...n.table, unit: n.table?.unit ?? msg('min'), rows: next } : undefined,
    })
  }
  const rules = graph.filter((i) => i.table)
  const index = new Map(graph.map((item) => [item.id, item]))
  return (
    <Dialog title={initial ? msg('Edit item') : msg('New item')} wide close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const parsed = nodeSchema.safeParse(n)
          if (!parsed.success)
            return invalid(msg('Fill in all required fields and each interval result.'))
          invalid('')
          save(parsed.data)
        }}
      >
        <div className="grid2">
          <label>
            {msg('Type')}{' '}
            <select
              value={n.kind}
              disabled={!!initial}
              onChange={(e) =>
                update({
                  kind: e.target.value as Kind,
                  sample: undefined,
                  table: undefined,
                  assertions: undefined,
                  choices: undefined,
                  module: undefined,
                })
              }
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {msg('Context')}{' '}
            <input
              placeholder={msg('For example, sales')}
              value={n.context}
              onChange={(e) => update({ context: e.target.value })}
            />
          </label>
        </div>
        <label>
          {msg('Title')}{' '}
          <input
            required
            maxLength={160}
            placeholder={msg('Name this item')}
            value={n.title}
            onChange={(e) => update({ title: e.target.value })}
          />
        </label>
        <label>
          {msg('Description')}{' '}
          <textarea
            rows={4}
            placeholder={msg('What should happen and under what conditions?')}
            value={n.text}
            onChange={(e) => update({ text: e.target.value })}
          />
        </label>
        {n.kind === 'context' && (
          <div className="stack callout">
            <label className="check">
              <input
                type="checkbox"
                checked={!!n.module}
                onChange={(e) =>
                  update({ module: e.target.checked ? { layer: 'product', summary: '' } : undefined })
                }
              />
              {msg('Show as a module')}
            </label>
            {n.module && (
              <>
                <small>
                  {msg(
                    'Link this context to its domains with Contains. Use labelled Uses links for requests to other modules.',
                  )}
                </small>
                <label>
                  {msg('Module layer')}
                  <select
                    value={n.module.layer}
                    onChange={(e) =>
                      update({
                        module: { ...n.module!, layer: e.target.value as 'product' | 'platform' },
                      })
                    }
                  >
                    <option value="product">{msg('Product modules')}</option>
                    <option value="platform">{msg('Platform modules')}</option>
                  </select>
                </label>
                <label>
                  {msg('Responsibility')}
                  <input
                    required
                    maxLength={160}
                    value={n.module.summary}
                    onChange={(e) => update({ module: { ...n.module!, summary: e.target.value } })}
                  />
                </label>
              </>
            )}
          </div>
        )}
        {n.kind === 'rule' && (
          <div className="stack callout">
            <div className="spread">
              <b>{msg('Decision table')}</b>
              <button
                type="button"
                className="subtle"
                onClick={() => rows([...(n.table?.rows ?? []), newBand()])}
              >
                <Plus /> {msg('Interval')}{' '}
              </button>
            </div>
            {n.table && (
              <>
                <label>
                  {msg('Unit')}{' '}
                  <input
                    required
                    value={n.table.unit}
                    onChange={(e) => update({ table: { ...n.table!, unit: e.target.value } })}
                  />
                </label>
                <small>
                  {msg('Leave the outer bound empty for an open-ended interval. Cover all numbers.')}{' '}
                </small>
                <label>
                  {msg('Cancellation in minutes')}
                  <select
                    value={n.table.cancellation?.creditRow ?? ''}
                    onChange={(e) =>
                      update({
                        table: {
                          ...n.table!,
                          cancellation: e.target.value ? { creditRow: e.target.value } : undefined,
                        },
                      })
                    }
                  >
                    <option value="">{msg('No balance changes')}</option>
                    {n.table.rows.map((r) => (
                      <option key={r.id} value={r.id}>
                        {msg('Return one credit')} · {r.result}
                      </option>
                    ))}
                  </select>
                </label>
                {n.table.rows.map((r, i) => {
                  const change = (d: Partial<Band>) =>
                    rows(n.table!.rows.map((b) => (b.id === r.id ? { ...b, ...d } : b)))
                  return (
                    <div className="flow bands" key={r.id}>
                      <select
                        aria-label={msg('Lower bound') + ' ' + (i + 1)}
                        value={+r.lower}
                        onChange={(e) => change({ lower: !!+e.target.value })}
                      >
                        <option value={1}>≥</option>
                        <option value={0}>&gt;</option>
                      </select>
                      <input
                        type="number"
                        step="any"
                        placeholder="−∞"
                        aria-label={msg('From') + ' ' + (i + 1)}
                        value={r.min ?? ''}
                        onChange={(e) =>
                          change({ min: e.target.value === '' ? null : e.target.valueAsNumber })
                        }
                      />
                      <select
                        aria-label={msg('Upper bound') + ' ' + (i + 1)}
                        value={+r.upper}
                        onChange={(e) => change({ upper: !!+e.target.value })}
                      >
                        <option value={1}>≤</option>
                        <option value={0}>&lt;</option>
                      </select>
                      <input
                        type="number"
                        step="any"
                        aria-label={msg('To') + ' ' + (i + 1)}
                        placeholder="+∞"
                        value={r.max ?? ''}
                        onChange={(e) =>
                          change({ max: e.target.value === '' ? null : e.target.valueAsNumber })
                        }
                      />
                      <input
                        required
                        placeholder={msg('Result')}
                        value={r.result}
                        onChange={(e) => change({ result: e.target.value })}
                      />
                      <button
                        type="button"
                        aria-label={msg('Remove interval')}
                        className="icon"
                        onClick={() => rows(n.table!.rows.filter((b) => b.id !== r.id))}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  )
                })}
              </>
            )}
          </div>
        )}
        {n.kind === 'example' && (
          <details open={!!n.choices}>
            <summary>{msg('Scenario actions')}</summary>
            <small>{msg('Describe two or more outcomes and link each to a tested rule or step.')}</small>
            {n.choices?.map((choice, i) => {
              const path = choice.path ?? []
              const last = index.get(path.at(-1) ?? '')
              const next = last ? successors(index, last) : undefined
              const edit = (fields: Partial<typeof choice>) =>
                update({ choices: n.choices!.map((v, j) => (j === i ? { ...v, ...fields } : v)) })
              return (
                <div className="stack callout" key={i}>
                  <label>
                    {msg('Action label')}
                    <input
                      required
                      maxLength={160}
                      value={choice.label}
                      onChange={(e) => edit({ label: e.target.value })}
                    />
                  </label>
                  <label>
                    {msg('What happens')}
                    <textarea
                      required
                      maxLength={800}
                      value={choice.outcome}
                      onChange={(e) => edit({ outcome: e.target.value })}
                    />
                  </label>
                  <label>
                    {msg('Source')}
                    <select
                      required
                      value={choice.source}
                      onChange={(e) => {
                        const source = e.target.value
                        edit({ source })
                        if (source && !n.links.some((l) => l.type === 'tests' && l.to === source))
                          update({ links: [...n.links, { type: 'tests', to: source }] })
                      }}
                    >
                      <option value="">{msg('Select an item')}</option>
                      {graph
                        .filter((g) => ['rule', 'step', 'constraint'].includes(g.kind))
                        .map((g) => (
                          <option value={g.id} key={g.id}>
                            {g.title}
                          </option>
                        ))}
                    </select>
                  </label>
                  <details>
                    <summary>
                      {msg('Scenario path')} · {path.length}
                    </summary>
                    <ol>
                      {path.map((id, j) => (
                        <li key={j}>{index.get(id)?.title ?? id}</li>
                      ))}
                    </ol>
                    {path.length > 0 && (
                      <button
                        type="button"
                        className="subtle"
                        onClick={() => edit({ path: path.length > 1 ? path.slice(0, -1) : undefined })}
                      >
                        {msg('Remove last step')}
                      </button>
                    )}
                    <label>
                      {msg('Append step')}
                      <select
                        value=""
                        disabled={path.length >= 80}
                        onChange={(e) => {
                          const to = e.target.value
                          if (!to) return
                          edit({ path: [...path, to] })
                          if (!n.links.some((l) => l.type === 'uses' && l.to === to))
                            update({ links: [...n.links, { type: 'uses', to }] })
                        }}
                      >
                        <option value="">{msg('Select an item')}</option>
                        {graph
                          .filter((g) => g.kind === 'step' && (!next || next.has(g.id)))
                          .map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.title} · {g.id}
                            </option>
                          ))}
                      </select>
                    </label>
                    <small>
                      {msg(
                        'After the first step, only linked transitions are available. Removing a step keeps its Uses link.',
                      )}
                    </small>
                  </details>
                  <button
                    type="button"
                    className="subtle"
                    onClick={() =>
                      update({
                        choices:
                          n.choices!.length <= 2 ? undefined : n.choices!.filter((_, j) => i !== j),
                      })
                    }
                  >
                    <Trash2 />
                    {n.choices!.length <= 2 ? msg('Remove both actions') : msg('Remove action')}
                  </button>
                </div>
              )
            })}
            <button
              type="button"
              className="btn"
              disabled={(n.choices?.length ?? 0) >= 8}
              onClick={() => {
                const add = {
                  label: '',
                  outcome: '',
                  source: n.links.find((l) => l.type === 'tests')?.to ?? '',
                }
                update({ choices: [...(n.choices ?? [add]), add] })
              }}
            >
              <Plus />
              {msg('Add action')}
            </button>
          </details>
        )}
        {n.kind === 'example' && (
          <details open={!!n.assertions}>
            <summary>{msg('Expected values in the rule table')}</summary>
            <small>
              {msg(
                'Enter the exact first cell in the row, column heading, and expected value. Link the example to the rule with “Tests”.',
              )}{' '}
            </small>
            {n.assertions?.map((a, i) => {
              const change = (field: keyof typeof a, value: string) =>
                update({
                  assertions: n.assertions!.map((v, j) => (j === i ? { ...v, [field]: value } : v)),
                })
              return (
                <div className="callout stack" key={i}>
                  <label>
                    {msg('Rule')}{' '}
                    <select required value={a.rule} onChange={(e) => change('rule', e.target.value)}>
                      <option value="">{msg('Select a rule')}</option>
                      {graph
                        .filter((g) => ['rule', 'constraint'].includes(g.kind))
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.title}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div className="grid3">
                    {(['row', 'column', 'expected'] as const).map((key, k) => (
                      <label key={key}>
                        {[msg('Row'), msg('Column'), msg('Expected')][k]}
                        <input
                          required
                          maxLength={160}
                          value={a[key]}
                          onChange={(e) => change(key, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                  <button
                    className="subtle"
                    type="button"
                    onClick={() =>
                      update({
                        assertions:
                          n.assertions!.length === 1
                            ? undefined
                            : n.assertions!.filter((_, j) => j !== i),
                      })
                    }
                  >
                    {msg('Remove expectation')}{' '}
                  </button>
                </div>
              )
            })}
            <button
              type="button"
              className="subtle"
              onClick={() =>
                update({
                  assertions: [...(n.assertions ?? []), { rule: '', row: '', column: '', expected: '' }],
                })
              }
            >
              {msg('Add expectation')}{' '}
            </button>
          </details>
        )}
        {n.kind === 'example' && rules.length > 0 && (
          <>
            <label>
              {msg('Numeric example')}{' '}
              <select
                value={n.sample?.rule ?? ''}
                onChange={(e) => {
                  const rule = e.target.value,
                    links = n.links.filter((l) => l.to !== rule || l.type !== 'tests')
                  update(
                    rule
                      ? {
                          sample: { rule, input: 0, expected: '' },
                          links: [...links, { type: 'tests', to: rule }],
                        }
                      : { sample: undefined },
                  )
                }}
              >
                <option value="">{msg('No numeric condition')}</option>
                {rules.map((r) => (
                  <option value={r.id} key={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </label>
            {n.sample && (
              <div className="grid2">
                <label>
                  {msg('Input value')}{' '}
                  <input
                    type="number"
                    step="any"
                    required
                    value={n.sample.input}
                    onChange={(e) => update({ sample: { ...n.sample!, input: e.target.valueAsNumber } })}
                  />
                </label>
                <label>
                  {msg('Expected result')}{' '}
                  <input
                    required
                    value={n.sample.expected}
                    onChange={(e) => update({ sample: { ...n.sample!, expected: e.target.value } })}
                  />
                </label>
              </div>
            )}
          </>
        )}
        <div className="stack">
          <div className="spread">
            <b>{msg('Outgoing links')}</b>
            <button
              type="button"
              className="subtle"
              disabled={!graph.some((g) => g.id !== n.id)}
              onClick={() => update({ links: [...n.links, { type: 'ref', to: '' }] })}
            >
              <Link2 /> {msg('Add link')}{' '}
            </button>
          </div>
          {n.links.map((l, i) => {
            const change = (type: Relation, to: string) =>
              update({ links: n.links.map((v, j) => (i === j ? { ...v, type, to } : v)) })
            const allowed = pairRules[l.type]?.[1]
            const targets = graph.filter((t) => n.id !== t.id && (!allowed || allowed.includes(t.kind)))
            return (
              <div key={i}>
                <div className="flow">
                  <select
                    aria-label={msg('Link')}
                    value={l.type}
                    onChange={(e) => change(e.target.value as Relation, '')}
                  >
                    {(Object.keys(relations) as Relation[])
                      .filter((t) => !pairRules[t] || pairRules[t]![0].includes(n.kind))
                      .map((t) => (
                        <option key={t} value={t}>
                          {relations[t]}
                        </option>
                      ))}
                  </select>
                  <select
                    aria-label={msg('Target')}
                    required
                    value={l.to}
                    onChange={(e) => change(l.type, e.target.value)}
                  >
                    <option value="">{msg('Select an item')}</option>
                    {targets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title} · {labels[t.kind]}
                      </option>
                    ))}
                  </select>
                  <button
                    className="icon"
                    type="button"
                    aria-label={msg('Remove link')}
                    onClick={() => update({ links: n.links.filter((_, j) => j !== i) })}
                  >
                    <X />
                  </button>
                </div>
                {(l.label !== undefined ||
                  l.type === 'next' ||
                  (l.type === 'uses' && (n.kind === 'context' || n.kind === 'example'))) && (
                  <input
                    aria-label={msg('Link label')}
                    placeholder={msg('Link label')}
                    value={l.label ?? ''}
                    maxLength={160}
                    onChange={(e) =>
                      update({
                        links: n.links.map((edge, j) =>
                          j === i ? { ...edge, label: e.target.value || undefined } : edge,
                        ),
                      })
                    }
                  />
                )}
              </div>
            )
          })}
        </div>
        {n.notes?.map((note, i) => (
          <details key={i}>
            <summary>
              {msg('Note ·')} {note.title}
            </summary>
            <div className="stack noteEditor">
              <label>
                {msg('Note title')}{' '}
                <input
                  required
                  maxLength={160}
                  value={note.title}
                  onChange={(e) =>
                    update({
                      notes: n.notes?.map((r, k) => (k === i ? { ...r, title: e.target.value } : r)),
                    })
                  }
                />
              </label>
              <label>
                {msg('Note text')}{' '}
                <textarea
                  rows={10}
                  maxLength={40000}
                  required
                  value={note.text}
                  onChange={(e) =>
                    update({
                      notes: n.notes?.map((r, k) => (k === i ? { ...r, text: e.target.value } : r)),
                    })
                  }
                />
              </label>
              <label>
                {msg('Note source')}{' '}
                <input
                  maxLength={800}
                  value={note.source}
                  onChange={(e) =>
                    update({
                      notes: n.notes?.map((r, k) => (k === i ? { ...r, source: e.target.value } : r)),
                    })
                  }
                />
              </label>
              <button
                className="subtle"
                type="button"
                onClick={() => update({ notes: n.notes?.filter((_, k) => k !== i) })}
              >
                {msg('Remove note')}{' '}
              </button>
            </div>
          </details>
        ))}
        <button
          className="subtle"
          type="button"
          onClick={() => update({ notes: [...(n.notes ?? []), { title: '', text: '', source: '' }] })}
        >
          <Plus />
          {msg('Add note')}{' '}
        </button>
        <label>
          {msg('Source')}{' '}
          <input
            placeholder={msg('Document, link, or rationale')}
            value={n.source}
            onChange={(e) => update({ source: e.target.value })}
          />
        </label>
        <Message error={validation || error} />
        <footer>
          <button type="button" className="btn" onClick={close}>
            {msg('Cancel')}{' '}
          </button>
          <button className="btn primary" disabled={busy}>
            {msg('Save to branch')}{' '}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
