import { msg } from './i18n.ts'
import { useEffect, useRef, useState } from 'react'
import { Check, Plus, ChevronDown, LogIn } from 'lucide-react'
import type { Me } from './api.ts'
import { roles } from './ui.tsx'

export function ProjectSwitch({
  me,
  current,
  name,
  choose,
  start,
  busy,
}: {
  me: Me
  current?: string
  name: string
  choose: (id: string) => void
  start: () => void
  busy: boolean
}) {
  const [open, toggle] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) toggle(false)
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        toggle(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  return (
    <div className="switcher" ref={root}>
      <button
        ref={trigger}
        className="project"
        title={msg('Switch project')}
        aria-expanded={open}
        aria-controls="project-list"
        onClick={() => toggle(!open)}
      >
        <span className="initial">{name[0]}</span>
        <strong>{name}</strong>
        <ChevronDown />
      </button>
      {open && (
        <div className="projectList" id="project-list">
          <h4>{me.user ? msg('My projects') : msg('Examples')}</h4>
          {!current && (
            <div className="projectOption">
              <span>
                {name}
                <small>{msg('View only')}</small>
              </span>
              <Check />
            </div>
          )}
          <div className="projectScroll">
            {me.projects.map((p) => (
              <button
                disabled={busy}
                className="projectOption"
                type="button"
                key={p.id}
                aria-current={current === p.id || undefined}
                onClick={() => {
                  toggle(false)
                  choose(p.id)
                }}
              >
                <span>
                  {p.name}
                  <small>{roles[p.role]}</small>
                </span>
                {current === p.id && <Check />}
              </button>
            ))}
            {!me.user && (
              <button
                className="projectOption"
                onClick={() => location.assign('/?example=' + (name === 'BAAG' ? 'studio' : 'baag'))}
              >
                {name === 'BAAG' ? msg('Forma Studio') : 'BAAG'}
              </button>
            )}
          </div>
          <button
            className="projectNew"
            disabled={busy}
            onClick={() => {
              toggle(false)
              start()
            }}
          >
            {me.user ? (
              <>
                <Plus />
                {msg('New project')}{' '}
              </>
            ) : (
              <>
                <LogIn />
                {me.first ? msg('Get started') : msg('Sign in')}
              </>
            )}
          </button>
        </div>
      )}
    </div>
  )
}
