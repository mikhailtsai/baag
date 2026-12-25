import { useState } from 'react'
import { ArrowUp, Clock3, Plus, Trash2 } from 'lucide-react'
import { cellOf, describeCell } from '../src/conditions.ts'
import { uid, type Conditions, type Fact, type Graph, type Item, type Range } from '../src/graph.ts'
import { Expectations } from './brief.tsx'
import { msg } from './i18n.ts'
import { interval } from './ui.tsx'

export function Planned() {
  return (
    <span className="pill planned">
      <Clock3 />
      {msg('Planned')}
    </span>
  )
}

// Everything exact about an item, the same way in every view.
export function Details({ item, graph }: { item: Item; graph: Graph }) {
  const { table, conditions, sample, facts, accepted } = item
  const rule = graph.find((n) => n.id === (facts ?? sample)?.rule)
  const known = facts && rule?.conditions?.facts
  return (
    <>
      {table && (
        <div className="ruleTable">
          <table>
            <thead>
              <tr>
                <th>{table.unit}</th>
                <th>{msg('Result')}</th>
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r) => (
                <tr key={r.id}>
                  <td>{interval(r)}</td>
                  <td>
                    {r.result}
                    {table.cancellation?.creditRow === r.id && <small>{msg('Return one credit')}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {conditions?.first && <small>{msg('The first matching row from the top decides.')}</small>}
      {conditions && (
        <div className="ruleTable">
          <table>
            <thead>
              <tr>
                {conditions.facts.map((f) => (
                  <th key={f.id}>
                    {f.name}
                    {f.unit && ', ' + f.unit}
                  </th>
                ))}
                <th>{msg('Result')}</th>
              </tr>
            </thead>
            <tbody>
              {conditions.rows.map((r) => (
                <tr key={r.id}>
                  {conditions.facts.map((f) => (
                    <td key={f.id}>{describeCell(cellOf(r, f.id), msg('any'))}</td>
                  ))}
                  <td>{r.result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Expectations item={item} />
      {(sample || facts) && (
        <div className="callout">
          {sample && (
            <>
              {sample.input} {rule?.table?.unit}
            </>
          )}
          {facts &&
            Object.entries(facts.values)
              .map(([id, value]) => {
                const f = known?.find((x) => x.id === id)
                return (f?.name ?? id) + ': ' + value + (f?.unit ? ' ' + f.unit : '')
              })
              .join(', ')}{' '}
          → <b>{(sample ?? facts)!.expected}</b>
        </div>
      )}
      {accepted?.map((a) => (
        <small key={a.check}>
          {msg('Explained')} · {a.reason}
        </small>
      ))}
    </>
  )
}

export function FactInputs({
  facts,
  values,
  change,
}: {
  facts: Fact[]
  values: Record<string, string | number>
  change: (values: Record<string, string | number>) => void
}) {
  return (
    <div className="grid2">
      {facts.map((f) => (
        <label key={f.id}>
          {f.name}
          {f.unit && ', ' + f.unit}
          {f.values ? (
            <select
              required
              value={values[f.id] ?? ''}
              onChange={(e) => change({ ...values, [f.id]: e.target.value })}
            >
              <option value="">{msg('Select a value')}</option>
              {f.values.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          ) : (
            <NumberInput
              value={values[f.id]}
              change={(n) => {
                const next = { ...values }
                if (n === undefined) delete next[f.id]
                else next[f.id] = n
                change(next)
              }}
            />
          )}
        </label>
      ))}
    </div>
  )
}
export function NumberInput({
  value,
  change,
  label,
}: {
  value: string | number | undefined
  change: (value: number | undefined) => void
  label?: string
}) {
  return (
    <input
      type="number"
      step="any"
      required
      aria-label={label}
      value={value ?? ''}
      onChange={(e) => change(e.target.value === '' ? undefined : e.target.valueAsNumber)}
    />
  )
}

const anyNumber = (): Range => ({ min: null, lower: true, max: null, upper: false })
// Typing a comma must not disturb the text, so the raw answer stays here.
function Choices({ fact, change }: { fact: Fact; change: (values: string[]) => void }) {
  const [text, type] = useState(fact.values!.join(', '))
  return (
    <label>
      {msg('Possible values, separated by commas')}
      <input
        required
        value={text}
        placeholder={msg('For example, single ticket, season pass')}
        onChange={(e) => {
          type(e.target.value)
          change([
            ...new Set(
              e.target.value
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            ),
          ])
        }}
      />
    </label>
  )
}
export function ConditionsEditor({
  value,
  change,
}: {
  value: Conditions
  change: (value: Conditions) => void
}) {
  const { facts, rows, first } = value
  const order = first ? { first } : {}
  const fact = (id: string, next: Fact) => {
    const old = facts.find((f) => f.id === id)!
    // A renamed value keeps its place in the rows. A removed one leaves them.
    const renamed = old.values?.length === next.values?.length
    change({
      ...order,
      facts: facts.map((f) => (f.id === id ? next : f)),
      rows: rows.map((r) => {
        const cell = cellOf(r, id)
        if (!cell || !next.values !== !old.values) return { ...r, when: without(r.when, id) }
        if (!Array.isArray(cell)) return r
        const kept = cell
          .map((v) => (renamed ? next.values![old.values!.indexOf(v)] : v))
          .filter((v) => next.values!.includes(v))
        return { ...r, when: kept.length ? { ...r.when, [id]: kept } : without(r.when, id) }
      }),
    })
  }
  const row = (id: string, fields: Partial<Conditions['rows'][number]>) =>
    change({ ...order, facts, rows: rows.map((r) => (r.id === id ? { ...r, ...fields } : r)) })
  return (
    <div className="stack">
      <small>
        {msg(
          'List the facts that decide, then say what happens in each case. Leave a case open where a fact does not matter.',
        )}
      </small>
      {facts.map((f, i) => (
        <fieldset key={f.id} className="fact stack">
          <legend>
            {msg('Fact')} {i + 1}
          </legend>
          <div className="grid2">
            <label>
              {msg('What is it?')}
              <input
                required
                maxLength={160}
                placeholder={msg('For example, ticket type')}
                value={f.name}
                onChange={(e) => fact(f.id, { ...f, name: e.target.value })}
              />
            </label>
            <label>
              {msg('What kind of answer?')}
              <select
                value={f.values ? 'choice' : 'number'}
                onChange={(e) =>
                  fact(f.id, {
                    id: f.id,
                    name: f.name,
                    ...(e.target.value === 'choice' ? { values: [] } : {}),
                  })
                }
              >
                <option value="choice">{msg('One of several values')}</option>
                <option value="number">{msg('A number')}</option>
              </select>
            </label>
          </div>
          {f.values ? (
            <Choices fact={f} change={(values) => fact(f.id, { ...f, values })} />
          ) : (
            <label>
              {msg('Unit')}
              <input
                maxLength={160}
                placeholder={msg('For example, hours')}
                value={f.unit ?? ''}
                onChange={(e) => fact(f.id, { ...f, unit: e.target.value || undefined })}
              />
            </label>
          )}
          {facts.length > 1 && (
            <button
              type="button"
              className="subtle"
              onClick={() =>
                change({
                  ...order,
                  facts: facts.filter((x) => x.id !== f.id),
                  rows: rows.map((r) => ({ ...r, when: without(r.when, f.id) })),
                })
              }
            >
              <Trash2 />
              {msg('Remove fact')}
            </button>
          )}
        </fieldset>
      ))}
      {facts.length < 5 && (
        <button
          type="button"
          className="subtle"
          onClick={() =>
            change({ ...order, facts: [...facts, { id: uid(), name: '', values: [] }], rows })
          }
        >
          <Plus />
          {msg('Add fact')}
        </button>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={!!first}
          onChange={(e) => change({ ...(e.target.checked ? { first: true } : {}), facts, rows })}
        />
        {msg('The first matching case from the top decides')}
      </label>
      {rows.map((r, i) => (
        <fieldset key={r.id} className="fact stack">
          <legend>
            {msg('Case')} {i + 1}
          </legend>
          {facts.map((f) => {
            const cell = cellOf(r, f.id)
            const label = f.name || msg('Fact')
            const set = (next?: string[] | Range) =>
              row(r.id, { when: next ? { ...r.when, [f.id]: next } : without(r.when, f.id) })
            if (f.values)
              return (
                <div key={f.id} className="flow wrap" role="group" aria-label={label}>
                  <b>{label}</b>
                  {f.values.map((v) => {
                    const chosen = Array.isArray(cell) && cell.includes(v)
                    return (
                      <label className="check" key={v}>
                        <input
                          type="checkbox"
                          checked={chosen}
                          onChange={() => {
                            const old = Array.isArray(cell) ? cell : []
                            const next = chosen ? old.filter((x) => x !== v) : [...old, v]
                            set(next.length ? next : undefined)
                          }}
                        />
                        {v}
                      </label>
                    )
                  })}
                  {!cell && <small>{msg('any')}</small>}
                </div>
              )
            const range = cell && !Array.isArray(cell) ? cell : anyNumber()
            const limits = (d: Partial<Range>) => {
              const next = { ...range, ...d }
              set(next.min === null && next.max === null ? undefined : next)
            }
            return (
              <div key={f.id} role="group" aria-label={label}>
                <b>
                  {label}
                  {f.unit && ', ' + f.unit}
                </b>
                <RangeInputs value={range} change={limits} />
              </div>
            )
          })}
          <label>
            {msg('What happens then?')}
            <input
              required
              maxLength={160}
              value={r.result}
              onChange={(e) => row(r.id, { result: e.target.value })}
            />
          </label>
          {first && i > 0 && (
            <button
              type="button"
              className="subtle"
              onClick={() => change({ ...order, facts, rows: rows.with(i - 1, r).with(i, rows[i - 1]) })}
            >
              <ArrowUp />
              {msg('Move the case up')}
            </button>
          )}
          {rows.length > 1 && (
            <button
              type="button"
              className="subtle"
              onClick={() => change({ ...order, facts, rows: rows.filter((x) => x.id !== r.id) })}
            >
              <Trash2 />
              {msg('Remove case')}
            </button>
          )}
        </fieldset>
      ))}
      {rows.length < 50 && (
        <button
          type="button"
          className="subtle"
          onClick={() =>
            change({ ...order, facts, rows: [...rows, { id: uid(), when: {}, result: '' }] })
          }
        >
          <Plus />
          {msg('Add case')}
        </button>
      )}
    </div>
  )
}
function without<T>(record: Record<string, T>, id: string) {
  const { [id]: _, ...rest } = record
  return rest
}
export function RangeInputs({
  value,
  change,
  suffix = '',
}: {
  value: Range
  change: (value: Partial<Range>) => void
  suffix?: string
}) {
  const parse = (s: string) => (s === '' ? null : Number(s))
  return (
    <div className="flow bands">
      <select
        aria-label={msg('Lower bound') + suffix}
        value={+value.lower}
        onChange={(e) => change({ lower: !!+e.target.value })}
      >
        <option value={1}>≥</option>
        <option value={0}>&gt;</option>
      </select>
      <input
        type="number"
        step="any"
        placeholder="−∞"
        aria-label={msg('From') + suffix}
        value={value.min ?? ''}
        onChange={(e) => change({ min: parse(e.target.value) })}
      />
      <select
        aria-label={msg('Upper bound') + suffix}
        value={+value.upper}
        onChange={(e) => change({ upper: !!+e.target.value })}
      >
        <option value={1}>≤</option>
        <option value={0}>&lt;</option>
      </select>
      <input
        type="number"
        step="any"
        placeholder="+∞"
        aria-label={msg('To') + suffix}
        value={value.max ?? ''}
        onChange={(e) => change({ max: parse(e.target.value) })}
      />
    </div>
  )
}
export const emptyConditions = (): Conditions => ({
  facts: [{ id: uid(), name: '', values: [] }],
  rows: [
    { id: uid(), when: {}, result: '' },
    { id: uid(), when: {}, result: '' },
  ],
})
