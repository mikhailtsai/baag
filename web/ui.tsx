import { useEffect, useRef, type ReactNode } from 'react'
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
import { labels, type Kind, type Item } from '../src/graph.ts'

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
  return (
    <div className="brand">
      <svg width="31" height="32" viewBox="0 0 32 32" fill="none" aria-hidden>
        <path
          d="M6 8v16l19-9-19-7M15 4v24"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        <path d="m5 22 20 3M24 7l-10 5" stroke="currentColor" strokeWidth="3" />
        {[
          [6, 8],
          [6, 24],
          [24, 15],
          [15, 4],
          [15, 28],
          [25, 6],
          [25, 25],
        ].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="3.5" fill="currentColor" />
        ))}
      </svg>
      baag
    </div>
  )
}
export function Tag({ kind, iconOnly }: { kind: Kind; iconOnly?: boolean }) {
  const Icon = Icons[kind]
  return (
    <span className={'tag ' + colors[kind]}>
      <span>
        <Icon size={15} />
      </span>
      {!iconOnly && labels[kind]}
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
        <button className="icon" type="button" onClick={close} aria-label="Закрыть">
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
        {extra && <small>{extra}</small>}
      </span>
      <ChevronRight size={15} />
    </button>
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
      .join(' и ') || 'Все значения'
  )
}
export const roles = { owner: 'Владелец', editor: 'Редактор', viewer: 'Читатель' }
export function Message({ error }: { error: string }) {
  return error ? (
    <p role="alert" className="notice danger">
      {error}
    </p>
  ) : null
}
