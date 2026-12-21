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
import { scenarios, tryNumber, type Scene } from '../src/tour.ts'
import { companion } from './companion.ts'
import { firstEdition } from './edition.ts'
import { msg } from './i18n.ts'
import { interval } from './ui.tsx'
import { RichText } from './text.tsx'
import './tour.css'

type Props = {
  graph: Graph
  at: Discussion['at']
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
  const effect =
    at.type === 'branch'
      ? msg(
          'Adds a blocking question to the draft. Existing candidates from this branch will be out of date.',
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
        : msg('Add blocking question')
  return (
    <div className="tourDiscuss">
      {(!!entries.length || (role === 'owner' && current)) && <h3>{msg('Team discussion')}</h3>}
      {entries.map((d) => (
        <article key={d.id}>
          <small>
            {d.author} ·{' '}
            {d.at.type === 'release' ? 'R' : d.at.type === 'candidate' ? msg('Review #') : 'v'}
            {d.at.rev}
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
  const option = selected == null ? undefined : scene.options[selected]
  const result = numeric ? tryNumber(scene, number) : undefined
  const source = option?.source ?? scene.item
  const value = numeric ? result?.row?.result : option?.outcome
  const selection = numeric
    ? number && (number + ' ' + scene.item.table!.unit).slice(0, 160)
    : option?.label
  const descriptive = scene.kind === 'process' || scene.kind === 'reading'
  const label =
    scene.kind === 'number'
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
      {(numeric || scene.options.length > 0) && (
        <>
          <div className="choiceHint">
            <h3>{label}</h3>
            {!descriptive && <small>{msg('Practice only · nothing is sent')}</small>}
          </div>
          {numeric ? (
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
          <div className={'tourResult' + (option || numeric ? ' shown' : '')} aria-live="polite">
            <Lightbulb aria-hidden />
            <div>
              <h3>
                {option?.headline ??
                  (numeric || scene.kind === 'table'
                    ? msg('According to the table')
                    : descriptive
                      ? msg('According to the specification')
                      : msg('What happens'))}
              </h3>
              {value ? (
                <RichText text={value} pick={props.open} />
              ) : (
                <p>
                  {numeric && !result
                    ? msg('Enter a number to try the rule.')
                    : option || numeric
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
          {numeric &&
            scene.item.table!.rows.map((r) => (
              <div key={r.id}>
                {interval(r)} {scene.item.table!.unit} → {r.result}
              </div>
            ))}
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
  const scenes = useMemo(() => {
    const all = scenarios(snapshot)
    return first ? firstEdition(snapshot, all) : all
  }, [snapshot, first])
  function go(i: number) {
    step(i)
    panel.current?.scrollTo(0, 0)
  }
  if (first === undefined) return <p className="tourLoading">{msg('Please wait…')}</p>
  const scene = scenes[index]
  const guided = first ? 3 : scenes.findIndex((s) => s.kind === 'process')
  const offset = guided > 0 && index >= guided ? guided : 0
  const total = guided > 0 && index < guided ? guided : scenes.length
  const options = (items: Scene[], start = 0) =>
    items.map((s, i) => (
      <option key={i} value={i + start}>
        {i + 1}. {s.title}
      </option>
    ))
  const changed = pin.type !== at.type || pin.rev !== at.rev || pin.id !== at.id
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
            {msg('Guided tour')}
          </div>
          <select
            aria-label={msg('Choose a scenario')}
            value={index}
            onChange={(e) => go(Number(e.target.value))}
          >
            {guided > 0 ? (
              <>
                <optgroup label={msg('Guided tour')}>{options(scenes.slice(0, guided))}</optgroup>
                <optgroup label={msg('All processes')}>{options(scenes.slice(guided), guided)}</optgroup>
              </>
            ) : (
              options(scenes)
            )}
          </select>
        </header>
        <section className="tourPanel">
          <div className="tourProgress">
            <span>
              {offset ? msg('Process') : msg('Scenario')} {index + 1 - offset} {msg('of')}{' '}
              {total - offset}
            </span>
            <progress value={index + 1 - offset} max={total - offset} />
            {scene.planned && <b>{msg('Planned')}</b>}
          </div>
          <TryScene key={index} scene={scene} props={props}>
            <nav className="tourNavigation">
              <button
                className="subtle"
                onClick={() => (index === offset && offset ? go(0) : index ? go(index - 1) : finish())}
              >
                <ArrowLeft />
                {index === offset && offset
                  ? msg('Guided tour')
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
                      {msg('All processes')}
                    </button>
                  ) : (
                    <button className="subtle" onClick={() => go(0)}>
                      <RotateCcw />
                      {msg('Guided tour')}
                    </button>
                  )}
                  {index > 0 && (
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
