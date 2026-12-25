import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, HelpCircle } from 'lucide-react'
import { gaps } from '../src/gaps.ts'
import { connected, exact, explained, missing, results, type Fix, type Todo } from '../src/fixes.ts'
import { uid, type Graph, type Issue, type Item, type Kind } from '../src/graph.ts'
import { describeValues } from '../src/conditions.ts'
import { msg, type Message } from './i18n.ts'
import { systemText } from './locales/system.ts'
import { labels } from './terms.ts'
import { Message as Failure, Rows, Tag } from './ui.tsx'
import { FactInputs, NumberInput } from './table.tsx'

type Save = (items: Item[], note: string) => void
type Props = {
  graph: Graph
  blocks: Issue[]
  // Without these a reader sees the list and cannot change anything.
  edit?: { save: Save; open: (item: Item) => void; describe: () => void }
  questions?: { id: string; item: string; body: string; planned?: boolean }[]
  answer?: (id: string) => void
  pick: (id: string) => void
  build?: () => void
  busy: boolean
  error: string
}
const actions: Partial<Record<Kind, Message>> = {
  actor: 'Who does this?',
  process: 'Which process does it belong to?',
  step: 'Which step?',
  example: 'Which example shows this?',
  goal: 'What should change for people?',
  screen: 'What do people see?',
}
const hints: Partial<Record<Kind, Message>> = {
  goal: 'Who gets which result, and how do you notice it?',
  actor: 'What may they decide or do?',
  step: 'What is the result of this step?',
  process: 'When does it start and when is it finished?',
  example: 'What is the situation and what must happen?',
  screen: 'What do people see and what can they do here?',
  rule: 'What is allowed, what is not, and in which case?',
  constraint: 'What must always stay true?',
}
const fresh = (kind: Kind, near?: Item): Item => ({
  id: uid(),
  kind,
  title: '',
  text: '',
  context: near?.context ?? '',
  source: '',
  links: [],
})

function NewItem({ item, change }: { item: Item; change: (item: Item) => void }) {
  return (
    <>
      <label>
        {msg('Title')}
        <input
          required
          maxLength={160}
          value={item.title}
          onChange={(e) => change({ ...item, title: e.target.value })}
        />
      </label>
      <label>
        {msg(hints[item.kind] ?? 'Description')}
        <textarea
          required
          rows={3}
          maxLength={20000}
          value={item.text}
          onChange={(e) => change({ ...item, text: e.target.value })}
        />
      </label>
    </>
  )
}
function Submit({ busy, children }: { busy: boolean; children?: ReactNode }) {
  return (
    <div className="flow wrap">
      <button className="btn primary" disabled={busy}>
        {msg('Save and continue')}
        <ArrowRight />
      </button>
      {children}
    </div>
  )
}
function Form({ children, submit }: { children: ReactNode; submit: () => void }) {
  return (
    <form
      data-draft
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {children}
    </form>
  )
}

function LinkFix({
  graph,
  item,
  fix,
  save,
  busy,
}: {
  graph: Graph
  item: Item
  fix: Extract<Fix, { do: 'link' }>
  save: Save
  busy: boolean
}) {
  const process = graph.find((n) => n.id === fix.within)
  const inside = process && new Set(process.links.filter((l) => l.type === 'contains').map((l) => l.to))
  const choices = graph.filter(
    (n) =>
      fix.kinds.includes(n.kind) &&
      n.id !== item.id &&
      (!inside || inside.has(n.id)) &&
      !(fix.reverse ? n : item).links.some(
        (l) => l.type === fix.type && l.to === (fix.reverse ? item : n).id,
      ),
  )
  // A new step also needs its place in a process, so only the list is offered.
  const creatable = !(fix.type === 'next' || (fix.type === 'applies' && fix.reverse))
  const [other, choose] = useState(choices.length ? '' : creatable ? 'new' : '')
  const [label, name] = useState('')
  const [draft, write] = useState(() => fresh(fix.kinds[0], item))
  const kind = fix.kinds.length === 1 ? fix.kinds[0] : undefined
  function submit() {
    const target =
      other === 'new' ? { ...draft, title: draft.title.trim() } : graph.find((n) => n.id === other)
    if (!target) return
    const [a, b] = connected(item, target, fix, label.trim())
    save([a, b], msg('Added') + ' · ' + target.title)
  }
  return (
    <Form submit={submit}>
      <label>
        {msg(
          fix.type === 'next'
            ? 'After which step does this happen?'
            : fix.type === 'applies'
              ? 'Where does this rule decide?'
              : fix.type === 'visibleTo'
                ? 'Who can open it?'
                : fix.type === 'changes'
                  ? 'Which step creates or changes it?'
                  : ((kind && actions[kind]) ?? 'What is it linked to?'),
        )}
        <select required autoFocus value={other} onChange={(e) => choose(e.target.value)}>
          <option value="">{msg('Select an item')}</option>
          {choices.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
              {!kind && ' · ' + labels[n.kind]}
            </option>
          ))}
          {creatable && <option value="new">{msg('Add a new one')}</option>}
        </select>
      </label>
      {fix.type === 'next' && (
        <label>
          {msg('In which case? Leave empty if always')}
          <input maxLength={160} value={label} onChange={(e) => name(e.target.value)} />
        </label>
      )}
      {other === 'new' && <NewItem item={draft} change={write} />}
      <Submit busy={busy} />
    </Form>
  )
}

function ValueFix({
  graph,
  item,
  fix,
  save,
  busy,
}: {
  graph: Graph
  item: Item
  fix: Extract<Fix, { do: 'value' }>
  save: Save
  busy: boolean
}) {
  const rule = graph.find((n) => n.id === fix.rule)!
  // A case already described in words gets its value and keeps its text.
  const existing = item.kind === 'example' ? item : undefined
  const [value, input] = useState<number | undefined>(fix.value)
  const [values, fill] = useState(fix.values ?? {})
  const [expected, expect] = useState('')
  const [title, name] = useState<string>()
  const said = rule.conditions
    ? describeValues(rule.conditions, values)
    : (value ?? '?') + ' ' + rule.table!.unit
  const suggested = (said + ' · ' + rule.title).slice(0, 160)
  return (
    <Form
      submit={() => {
        const given = rule.conditions ? values : value
        if (given === undefined) return
        const example = existing ?? {
          ...fresh('example', rule),
          title: (title ?? suggested).trim(),
          text: said + ' → ' + expected,
        }
        save([exact(example, rule, given, expected)], msg('Added') + ' · ' + example.title)
      }}
    >
      {existing && <p>{existing.text}</p>}
      {rule.conditions ? (
        <FactInputs facts={rule.conditions.facts} values={values} change={fill} />
      ) : (
        <label>
          {msg('Value to check')} · {rule.table!.unit}
          <NumberInput value={value} change={input} />
        </label>
      )}
      <label>
        {msg('What must happen?')}
        <select required value={expected} onChange={(e) => expect(e.target.value)}>
          <option value="">{msg('Select a result')}</option>
          {results(rule).map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </label>
      <small>
        {msg(
          'Answer from the business, not from the table. A difference shows a mistake in one of them.',
        )}
      </small>
      {!existing && (
        <label>
          {msg('Example name')}
          <input
            required
            maxLength={160}
            value={title ?? suggested}
            onChange={(e) => name(e.target.value)}
          />
        </label>
      )}
      <Submit busy={busy} />
    </Form>
  )
}

function CreateFix({
  graph,
  kind,
  process,
  save,
  busy,
}: {
  graph: Graph
  kind: Kind
  // The process that lacks another outcome.
  process?: Item
  save: Save
  busy: boolean
}) {
  const [draft, write] = useState(() => fresh(kind, process ?? graph[0]))
  const [other, choose] = useState('')
  const steps = process?.links.filter((l) => l.type === 'contains').map((l) => l.to)
  const link: Extract<Fix, { do: 'link' }> | undefined = {
    goal: { do: 'link', type: 'uses', kinds: ['process'] } as const,
    actor: { do: 'link', type: 'acts', kinds: ['step'] } as const,
    example: { do: 'link', type: 'tests', kinds: process ? ['step'] : ['step', 'rule'] } as const,
    screen: { do: 'link', type: 'visibleTo', kinds: ['actor'] } as const,
  }[kind as string] as Extract<Fix, { do: 'link' }> | undefined
  const choices = graph.filter((n) => link?.kinds.includes(n.kind) && (!steps || steps.includes(n.id)))
  const label = {
    goal: 'Which process leads to it?',
    actor: 'What do they do?',
    example: process ? 'At which step does it happen?' : 'What does it show?',
    screen: 'Who can open it?',
  }[kind as string] as Message | undefined
  return (
    <Form
      submit={() => {
        const target = graph.find((n) => n.id === other)
        const item = target && link ? connected(draft, target, link)[0] : draft
        save([item], msg('Added') + ' · ' + draft.title)
      }}
    >
      {process && <p>{msg('Think of a refusal, a cancellation or a mistake. What happens then?')}</p>}
      <NewItem item={draft} change={write} />
      {link && choices.length > 0 && (
        <label>
          {msg(label!)}
          <select required value={other} onChange={(e) => choose(e.target.value)}>
            <option value="">{msg('Select an item')}</option>
            {choices.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <Submit busy={busy} />
    </Form>
  )
}

function TextFix({
  item,
  twin,
  field,
  save,
  busy,
}: {
  item: Item
  twin?: Item
  field: 'title' | 'text'
  save: Save
  busy: boolean
}) {
  const [value, write] = useState(item[field])
  return (
    <Form submit={() => save([{ ...item, [field]: value.trim() }], msg('Changed') + ' · ' + item.title)}>
      {twin && <p>{twin.text || twin.title}</p>}
      <label>
        {msg(field === 'title' ? 'Title' : (hints[item.kind] ?? 'Description'))}
        {field === 'title' ? (
          <input
            required
            autoFocus
            maxLength={160}
            value={value}
            onChange={(e) => write(e.target.value)}
          />
        ) : (
          <textarea
            required
            autoFocus
            rows={5}
            maxLength={20000}
            value={value}
            onChange={(e) => write(e.target.value)}
          />
        )}
      </label>
      <Submit busy={busy} />
    </Form>
  )
}

function Explain({ item, gap, save, busy }: { item: Item; gap: Todo; save: Save; busy: boolean }) {
  const [reason, write] = useState('')
  return (
    <details className="explain">
      <summary>{msg('It is right as it is')}</summary>
      <Form
        submit={() => save([explained(item, gap.check!, reason)], msg('Explained') + ' · ' + item.title)}
      >
        <label>
          {msg('Why? The owner reads this before approving.')}
          <input required maxLength={160} value={reason} onChange={(e) => write(e.target.value)} />
        </label>
        <button className="btn" disabled={busy}>
          {msg('Save reason')}
        </button>
      </Form>
    </details>
  )
}

const keyOf = (t: Todo) => [t.check, t.id, t.other, t.message].join('|')
export function useMissing(graph: Graph, blocks: Issue[]) {
  return useMemo(() => missing(graph, blocks, gaps(graph)), [graph, blocks])
}

export function Missing({
  graph,
  blocks,
  edit,
  questions = [],
  answer,
  pick,
  build,
  busy,
  error,
}: Props) {
  const all = useMissing(graph, blocks)
  const open = all.filter((t) => !t.accepted)
  const settled = all.filter((t) => t.accepted)
  const blocking = open.filter((t) => t.blocks)
  const holding = questions.filter((q) => !q.planned).length
  const [position, move] = useState(0)
  const active = Math.min(position, open.length - 1)
  const chosen = useRef<HTMLDivElement>(null)
  const [saved, count] = useState(graph)
  // After a saved fix the next gap takes the same place in the list.
  useEffect(() => {
    if (saved === graph) return
    count(graph)
    chosen.current?.scrollIntoView({ block: 'nearest' })
  }, [graph])
  const index = useMemo(() => new Map(graph.map((n) => [n.id, n])), [graph])
  const find = (id?: string) => index.get(id ?? '')
  function repair(t: Todo) {
    if (!edit) return
    const { save } = edit
    const item = find(t.id)
    const { fix } = t
    const common = { graph, save, busy }
    if (fix?.do === 'create') {
      if (fix.kind === 'process')
        return (
          <button className="btn primary" onClick={edit.describe}>
            {msg('Describe a process')}
          </button>
        )
      return <CreateFix {...common} kind={fix.kind} process={item} />
    }
    if (!item) return
    if (fix?.do === 'link') return <LinkFix {...common} item={item} fix={fix} />
    if (fix?.do === 'value') return <ValueFix {...common} item={item} fix={fix} />
    if (fix?.do === 'edit' && (fix.field === 'title' || fix.field === 'text'))
      return (
        <TextFix
          {...{ item, save, busy }}
          field={fix.field}
          twin={fix.field === 'title' ? find(t.other) : undefined}
        />
      )
    return (
      <button className="btn primary" onClick={() => edit.open(item)}>
        {msg(fix?.do === 'edit' && fix.field === 'table' ? 'Correct the table' : 'Open and correct')}
      </button>
    )
  }
  const row = (t: Todo, i: number) => {
    const n = find(t.id)
    const text = systemText(t.message)
    if (i !== active)
      return (
        <button
          key={keyOf(t)}
          type="button"
          className={'gap' + (t.blocks ? ' blocks' : '')}
          onClick={() => move(i)}
        >
          {n && <Tag kind={n.kind} iconOnly />}
          <span>
            {text}
            {n && <small>{n.title}</small>}
          </span>
          <ChevronRight />
        </button>
      )
    return (
      <div key={keyOf(t)} ref={chosen} className={'gap active' + (t.blocks ? ' blocks' : '')}>
        <div className="spread">
          <strong>{text}</strong>
          <span className="pill">{t.blocks ? msg('Blocks a release') : msg('Please check')}</span>
        </div>
        {n && (
          <button type="button" className="textBtn" onClick={() => pick(n.id)}>
            <Tag kind={n.kind} />
            {n.title}
            <ChevronRight />
          </button>
        )}
        {repair(t)}
        {edit && n && t.check && <Explain item={n} gap={t} save={edit.save} busy={busy} />}
        {open.length > 1 && (
          <button className="subtle" onClick={() => move((active + 1) % open.length)}>
            {msg('Skip for now')}
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="stack missing">
      <div className={'notice ' + (blocking.length || holding ? 'warning' : 'success')} role="status">
        {blocking.length || holding ? <AlertTriangle /> : <CheckCircle2 />}
        <span>
          {blocking.length || holding
            ? msg('Blocks a release') + ' · ' + (blocking.length + holding)
            : msg('Nothing blocks a release')}
          {open.length > blocking.length &&
            '. ' + msg('Worth checking') + ' · ' + (open.length - blocking.length)}
        </span>
      </div>
      <Failure error={error} />
      {questions.map((q) => (
        <div className={q.planned ? 'gap' : 'gap blocks'} key={q.id}>
          <HelpCircle />
          <span>
            {q.body}
            <small>
              {msg('Question for the owner')} · {find(q.item)?.title}
              {q.planned && ' · ' + msg('Planned')}
            </small>
          </span>
          {answer && (
            <button className="btn" onClick={() => answer(q.id)}>
              {msg('Reply')}
            </button>
          )}
        </div>
      ))}
      <Rows items={open} reach={active}>
        {row}
      </Rows>
      {!blocking.length && !holding && build && (
        <button className="btn primary" onClick={build}>
          {msg('Build candidate|action')}
          <ArrowRight />
        </button>
      )}
      {settled.length > 0 && (
        <details>
          <summary>
            {msg('Explained')} · {settled.length}
          </summary>
          <Rows items={settled}>
            {(t) => {
              const n = find(t.id)!
              return (
                <div className="gap" key={keyOf(t)}>
                  <span>
                    {systemText(t.message)}
                    <small>
                      {n.title} · {t.accepted}
                    </small>
                  </span>
                  {edit && (
                    <button
                      className="subtle"
                      disabled={busy}
                      onClick={() =>
                        edit.save([explained(n, t.check!, '')], msg('Changed') + ' · ' + n.title)
                      }
                    >
                      {msg('Check again')}
                    </button>
                  )}
                </div>
              )
            }}
          </Rows>
        </details>
      )}
      <small>
        {msg(
          'An empty list means that these checks found nothing. It does not prove that the business is described correctly.',
        )}
      </small>
    </div>
  )
}
