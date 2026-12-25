import { msg } from './i18n.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  X,
  Shapes,
  Box,
  Library,
  Target,
  BookOpen,
  Users,
  Database,
  Workflow,
  Footprints,
  Scale,
  ShieldCheck,
  PanelsTopLeft,
  ArrowLeftRight,
  GitPullRequest,
  FlaskConical,
  ChevronRight,
} from 'lucide-react'
import { type Kind, type Item } from '../src/graph.ts'
import { labels } from './terms.ts'

export const Icons = {
  domain: Shapes,
  context: Box,
  goal: Target,
  term: BookOpen,
  actor: Users,
  object: Database,
  process: Workflow,
  step: Footprints,
  rule: Scale,
  constraint: ShieldCheck,
  screen: PanelsTopLeft,
  exchange: ArrowLeftRight,
  decision: GitPullRequest,
  example: FlaskConical,
}
export const colors: Record<Kind, string> = {
  domain: 'blue',
  context: 'purple',
  goal: 'pink',
  term: 'teal',
  actor: 'purple',
  object: 'pink',
  process: 'blue',
  step: 'blue',
  rule: 'amber',
  constraint: 'amber',
  screen: 'pink',
  exchange: 'blue',
  decision: 'purple',
  example: 'teal',
}
export function Brand() {
  return <img className="brand" src="/baag.svg" width="78" height="32" alt="baag" />
}
export function Tag({ kind, iconOnly, module }: { kind: Kind; iconOnly?: boolean; module?: boolean }) {
  const Icon = Icons[kind]
  return (
    <span className={'tag ' + colors[kind]}>
      <span>
        <Icon size={15} />
      </span>
      {!iconOnly && (module ? msg('Module') : labels[kind])}
    </span>
  )
}
export function Dialog({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = box.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={box}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      className={wide ? 'wide' : ''}
    >
      <header>
        <h2>{title}</h2>
        <button className="icon" type="button" onClick={close} aria-label={msg('Close')}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function Row({ n, onClick, extra }: { n: Item; onClick: () => void; extra?: string }) {
  return (
    <button type="button" className="row" onClick={onClick}>
      <Tag kind={n.kind} iconOnly />
      <span>
        {n.title}
        {n.later && <span className="pill planned">{msg('Planned')}</span>}
        {extra && <small>{extra}</small>}
      </span>
      <ChevronRight size={15} />
    </button>
  )
}
// A long list opens in portions, so a large specification does not freeze the
// page. The item at reach is always included.
const portion = 200
export function Rows<T>(props: {
  items: T[]
  reach?: number
  children: (item: T, i: number) => ReactNode
}) {
  const { items, reach = 0, children } = props
  const [limit, more] = useState(portion)
  const shown = Math.max(limit, reach + 1)
  return (
    <>
      {items.slice(0, shown).map(children)}
      {shown < items.length && (
        <button type="button" className="btn" onClick={() => more(shown + portion)}>
          {msg('Show more · remaining')} {items.length - shown}
        </button>
      )}
    </>
  )
}
// One example can belong to many rules and one rule to many steps, so a closed
// group builds its content only when somebody opens it. Then it stays.
export function Group(props: {
  title: ReactNode
  count: ReactNode
  open?: boolean
  children: () => ReactNode
}) {
  const { title, count, open = false, children } = props
  const [opened, build] = useState(open)
  return (
    <details open={open} onToggle={(e) => e.currentTarget.open && build(true)}>
      <summary>
        {title} <small>{count}</small>
      </summary>
      {opened && children()}
    </details>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <Library size={28} />
      <div>{children}</div>
    </div>
  )
}
export function interval(r: { min: number | null; lower: boolean; max: number | null; upper: boolean }) {
  return (
    [
      r.min == null ? '' : (r.lower ? '≥ ' : '> ') + r.min,
      r.max == null ? '' : (r.upper ? '≤ ' : '< ') + r.max,
    ]
      .filter(Boolean)
      .join(' ' + msg('and') + ' ') || msg('All values')
  )
}
export const roles = { owner: msg('Owner'), editor: msg('Editor'), viewer: msg('Viewer') }
export function Message({ error }: { error: string }) {
  return error ? (
    <p role="alert" className="notice danger">
      {error}
    </p>
  ) : null
}
