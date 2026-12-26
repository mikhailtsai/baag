import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CirclePlay,
  CornerDownRight,
  Lightbulb,
  MessageCircleQuestion,
  PencilLine,
  RotateCcw,
  Send,
} from 'lucide-react'
import type { Graph } from '../src/graph.ts'
import type { Action, Discussion, Role } from '../src/workflow.ts'
import { scenarios, tourGroups, tryNumber, type Scene } from '../src/tour.ts'
import { companion } from './companion.ts'
import { firstEdition } from './edition.ts'
import { msg } from './i18n.ts'
import { interval } from './ui.tsx'
import { RichText } from './text.tsx'
import { answers, describeValues } from '../src/conditions.ts'
import { rowValues } from '../src/fixes.ts'
import { Details, FactInputs } from './table.tsx'
import './tour.css'

type Props = {
  before: Graph
  graph: Graph
  at: Discussion['at']
  // The name of a release, such as R2.
  release?: string
  current: boolean
  role?: Role
  discussions: Discussion[]
  busy: boolean
  send: (action: Action, success: () => void) => void
  open: (id: string) => void
  finish: () => void
}

function Feedback({ props, scene, selection }: { props: Props; scene: Scene; selection?: string }) {
  const { role, discussions, at, send, busy, current } = props
  const [form, setForm] = useState<'request' | 'discuss' | { reply: string }>()
  const [body, write] = useState('')
  const item = scene.item.id
  const entries = discussions.filter((d) => d.at.id === at.id && d.item === item)
  const request = form === 'request'
  const start = (mode: typeof form) => {
    setForm(mode)
    write('')
  }
  const waits = scene.item.later && at.type !== 'candidate'
  const effect = waits
    ? msg(
        at.type === 'branch'
          ? 'Adds a question to the draft. The item is planned, so it waits and does not block a release.'
          : 'Creates a branch from this release with the question. The item is planned, so it waits and does not block a release.',
      )
    : at.type === 'branch'
      ? msg(
          'Adds a blocking question to the draft. Candidates with this item will be out of date. Those that lack a later edit of it from this draft stay ready.',
        )
      : at.type === 'candidate'
        ? msg('Returns this candidate for changes. A new candidate will be needed.')
        : msg(
            'Creates a branch from this release. The release stays unchanged. Your answer on the branch is required before approval.',
          )
  const submit =
    at.type === 'release'
      ? msg('Create branch and request change')
      : at.type === 'candidate'
        ? msg('Return candidate')
        : msg(waits ? 'Add question' : 'Add blocking question')
  return (
    <div className="tourDiscuss">
      {(!!entries.length || (role === 'owner' && current)) && <h3>{msg('Team discussion')}</h3>}
      {entries.map((d) => (
        <article key={d.id}>
          <small>
            {d.author} ·{' '}
            {d.at.type === 'release'
              ? props.release
              : (d.at.type === 'candidate' ? msg('Review #') : 'v') + d.at.rev}
            {d.selection && ' · ' + d.selection}
          </small>
          <p>{d.body}</p>
          {d.reply ? (
            <div>
              <CornerDownRight size={15} /> <b>{d.reply.author}</b> · {d.reply.body}
            </div>
          ) : (
            <>
              <small>{msg('Awaiting reply')}</small>
              {role && role !== 'viewer' && !form && (
                <button className="subtle" onClick={() => start({ reply: d.id })}>
                  {msg('Reply')}
                </button>
              )}
            </>
          )}
        </article>
      ))}
      {!form &&
        (role === 'owner' && current ? (
          <div className="flow wrap">
            <button className="btn" onClick={() => start('discuss')}>
              <MessageCircleQuestion />
              {msg('Ask a question')}
            </button>
            <button className="btn" onClick={() => start('request')}>
              <PencilLine />
              {msg('Request a change')}
            </button>
          </div>
        ) : (
          <small>
            {role
              ? msg(
                  'Questions and change requests are available to the project owner in the current version.',
                )
              : msg('Open a personal project to ask the team or request changes.')}
          </small>
        ))}
      {form && (
        <form
          className="stack"
          // A new version of a draft ends the tour. The text of a candidate never changes.
          data-draft={at.type === 'branch' || undefined}
          onSubmit={(e) => {
            e.preventDefault()
            if (!body.trim() || busy) return
            const action: Action =
              typeof form === 'object'
                ? { op: 'reply', discussion: form.reply, body }
                : request
                  ? { op: 'request', at, item, body, selection }
                  : { op: 'discuss', at, item, selection, body }
            send(action, () => start(undefined))
          }}
        >
          {typeof form === 'string' && selection && (
            <small>
              {scene.title} · {selection}
            </small>
          )}
          <label>
            {typeof form === 'object'
              ? msg('Team reply')
              : request
                ? msg('Describe the expected behavior')
                : msg('Ask about this scenario')}
            <textarea
              rows={3}
              autoFocus
              required
              maxLength={request ? 160 : 1200}
              value={body}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          {typeof form === 'string' && (
            <small>
              {request
                ? effect
                : msg('The team can reply here or via MCP. Questions do not block release.')}
            </small>
          )}
          <div className="flow wrap">
            <button
              type="submit"
              className="btn primary"
              disabled={busy || !body.trim() || (typeof form === 'string' && !current)}
            >
              <Send />
              {request ? submit : form === 'discuss' ? msg('Send question') : msg('Save reply')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => start(undefined)}>
              {msg('Cancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

function TryScene({ scene, props, children }: { scene: Scene; props: Props; children: ReactNode }) {
  const [selected, choose] = useState<number>()
  const [number, type] = useState(String(scene.samples?.[0]?.input ?? ''))
  const numeric = scene.kind === 'number'
  const table = scene.kind === 'facts' ? scene.item.conditions : undefined
  const [facts, fill] = useState(() => (table ? rowValues(table, table.rows[0]) : {}))
  const complete = !!table && Object.keys(facts).length === table.facts.length
  const cases = complete ? answers(table, facts) : []
  const found = cases.length === 1 ? cases[0] : undefined
  const option = selected == null ? undefined : scene.options[selected]
  const result = numeric ? tryNumber(scene, number) : undefined
  const source = option?.source ?? scene.item
  const value = table ? found?.result : numeric ? result?.row?.result : option?.outcome
  const typed = numeric || !!table
  const selection = table
    ? complete && describeValues(table, facts).slice(0, 160)
    : numeric
      ? number && (number + ' ' + scene.item.table!.unit).slice(0, 160)
      : option?.label
  const descriptive = scene.kind === 'process' || scene.kind === 'reading'
  const label =
    scene.kind === 'number' || scene.kind === 'facts'
      ? msg('Change the input')
      : scene.kind === 'table'
        ? scene.options[0]?.evidence
          ? msg('Who opens the link?')
          : msg('Choose a role or column')
        : scene.kind === 'process'
          ? msg('Explore the steps and examples')
          : scene.kind === 'reading'
            ? msg('Related items')
            : msg('Choose an action')
  return (
    <>
      <div className="tourPrompt">
        <h1>{scene.title}</h1>
        <RichText text={scene.prompt} pick={props.open} />
      </div>
      {(typed || scene.options.length > 0) && (
        <>
          <div className="choiceHint">
            <h3>{label}</h3>
            {!descriptive && <small>{msg('Practice only · nothing is sent')}</small>}
          </div>
          {table ? (
            <FactInputs facts={table.facts} values={facts} change={fill} />
          ) : numeric ? (
            <div className="tourNumeric">
              <label>
                <input
                  type="number"
                  step="any"
                  aria-label={msg('Input value')}
                  value={number}
                  onChange={(e) => type(e.target.value)}
                />
                {scene.item.table!.unit}
              </label>
              {[...new Set(scene.samples?.map((s) => s.input))].map((n) => (
                <button
                  className="btn"
                  aria-pressed={number === String(n)}
                  key={n}
                  onClick={() => type(String(n))}
                >
                  {n} {scene.item.table!.unit}
                </button>
              ))}
            </div>
          ) : (
            <div className={'tourOptions' + (descriptive ? ' tourSteps' : '')}>
              {scene.options.map((o, i) => (
                <button key={i} aria-pressed={i === selected} onClick={() => choose(i)}>
                  <span>{i + 1}</span>
                  {o.label}
                </button>
              ))}
            </div>
          )}
          <div className={'tourResult' + (option || typed ? ' shown' : '')} aria-live="polite">
            <Lightbulb aria-hidden />
            <div>
              <h3>
                {option?.headline ??
                  (typed || scene.kind === 'table'
                    ? msg('According to the table')
                    : descriptive
                      ? msg('According to the specification')
                      : msg('What happens'))}
              </h3>
              {value ? (
                <RichText text={value} pick={props.open} />
              ) : (
                <p>
                  {(numeric && !result) || (table && !complete)
                    ? msg(
                        table
                          ? 'Fill in every value to see the outcome.'
                          : 'Enter a number to try the rule.',
                      )
                    : option || typed
                      ? msg('No unique result. Review the rule.')
                      : msg('Select an option above to see the outcome.')}
                </p>
              )}
              {result?.row && (
                <small>
                  {scene.item.table!.unit} · {interval(result.row)}
                </small>
              )}
              {(option?.mismatch || result?.mismatch) && (
                <p className="notice warning">{msg('The result differs from the example.')}</p>
              )}
            </div>
          </div>
        </>
      )}
      <details className="tourEvidence">
        <summary>
          <BookOpen size={16} />
          {value ? msg('Why this result?') : msg('Read the source')}
        </summary>
        <div className="stack">
          {option?.evidence && <b>{option.evidence}</b>}
          {source !== scene.item && <RichText text={source.text} pick={props.open} />}
          {typed && <Details item={scene.item} graph={[]} />}
          <button className="textBtn" onClick={() => props.open(source.id)}>
            {msg('Open source item')} · {source.title}
            <ArrowRight size={15} />
          </button>
        </div>
      </details>
      {children}
      <Feedback {...{ props, scene, selection: selection || undefined }} />
    </>
  )
}

export function Tour(props: Props) {
  const { graph, at, finish } = props
  const [pin] = useState(at)
  const [snapshot] = useState(graph)
  const [base] = useState(props.before)
  const [first, edition] = useState<boolean>()
  const [index, step] = useState(0)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    void companion(snapshot)
      .then((result) => {
        if (live) edition(!!result)
      })
      .catch(() => {
        if (live) edition(false)
      })
    return () => {
      live = false
    }
  }, [snapshot])
  const { scenes, sections } = useMemo(() => {
    const all = scenarios(snapshot)
    const groups = tourGroups(base, snapshot, all)
    if (first) {
      const edition = firstEdition(snapshot, all)
      groups.updates = []
      groups.other = edition.slice(0, 3)
      groups.processes = edition.slice(3)
    }
    const scenes: Scene[] = []
    const sections: { label: string; items: Scene[]; start: number; end: number }[] = []
    function add(label: string, items: Scene[]) {
      if (!items.length) return
      const start = scenes.length
      for (const scene of items) scenes.push(scene)
      sections.push({ label, items, start, end: scenes.length })
    }
    add(msg('In this version'), groups.updates)
    add(msg('Guided tour'), groups.other)
    add(msg('All processes'), groups.processes)
    return { scenes, sections }
  }, [snapshot, base, first])
  function go(i: number) {
    step(i)
    panel.current?.scrollTo(0, 0)
  }
  if (first === undefined) return <p className="tourLoading">{msg('Please wait…')}</p>
  const scene = scenes[index]
  const active = sections.findIndex((s) => index < s.end)
  const section = sections[active]
  const offset = section?.start ?? 0
  const total = section?.end ?? 0
  const options = (items: Scene[], start = 0) =>
    items.map((s, i) => (
      <option key={i} value={i + start}>
        {i + 1}. {s.title}
      </option>
    ))
  // The text of a candidate never changes. New answers or its release only move its number.
  const changed = pin.id !== at.id || (at.type === 'branch' && pin.rev !== at.rev)
  if (changed || !scene)
    return (
      <div className="tourLoading stack">
        <p>
          {changed
            ? msg('Version changed. Reopen the tour to see the latest version.')
            : msg('Start with a goal')}
        </p>
        <button className="btn" onClick={finish}>
          {msg('Return to the specification')}
        </button>
      </div>
    )
  return (
    <div className="scroll tour" ref={panel}>
      <div className="tourFrame">
        <header>
          <div className="tourCaption">
            <CirclePlay size={18} />
            {section.label}
          </div>
          <select
            aria-label={msg('Choose a scenario')}
            value={index}
            onChange={(e) => go(Number(e.target.value))}
          >
            {sections.map((s) => (
              <optgroup key={s.start} label={s.label}>
                {options(s.items, s.start)}
              </optgroup>
            ))}
          </select>
        </header>
        <section className="tourPanel">
          <div className="tourProgress">
            <span>
              {scene.kind === 'process' ? msg('Process') : msg('Scenario')} {index + 1 - offset}{' '}
              {msg('of')} {total - offset}
            </span>
            <progress value={index + 1 - offset} max={total - offset} />
            {(scene.planned || scene.item.later) && <b>{msg('Planned')}</b>}
          </div>
          <TryScene key={index} scene={scene} props={props}>
            <nav className="tourNavigation">
              <button
                className="subtle"
                onClick={() =>
                  index === offset && offset
                    ? go(sections[active - 1].start)
                    : index
                      ? go(index - 1)
                      : finish()
                }
              >
                <ArrowLeft />
                {index === offset && offset
                  ? sections[active - 1].label
                  : index
                    ? msg('Previous scenario')
                    : msg('Return to the specification')}
              </button>
              {index + 1 < total ? (
                <button className="btn primary" onClick={() => go(index + 1)}>
                  {msg('Next scenario')}
                  <ArrowRight />
                </button>
              ) : (
                <>
                  {total < scenes.length ? (
                    <button className="subtle" onClick={() => go(total)}>
                      <BookOpen />
                      {sections[active + 1].label}
                    </button>
                  ) : (
                    <button className="subtle" onClick={() => go(0)}>
                      <RotateCcw />
                      {sections[0].label}
                    </button>
                  )}
                  {(index > 0 || sections.length > 1) && (
                    <button className="btn primary" onClick={finish}>
                      {msg('Return to overview')}
                      <ArrowRight />
                    </button>
                  )}
                </>
              )}
            </nav>
          </TryScene>
        </section>
        <small>{msg('Simulation only. No changes, approvals, or external calls.')}</small>
      </div>
    </div>
  )
}
