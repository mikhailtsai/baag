import { msg } from './i18n.ts'
import { useState } from 'react'
import { uid, type Graph, type Item } from '../src/graph.ts'
import { Dialog, Message } from './ui.tsx'

export function Process({
  language,
  close,
  error,
  busy,
  save,
}: {
  language: import('./i18n.ts').Language
  close: () => void
  error: string
  busy: boolean
  save: (items: Graph) => void
}) {
  const [page, next] = useState(0)
  const steps = [msg('Goal'), msg('Participant and action'), msg('Two examples')]
  const [name, title] = useState(''),
    [goal, setGoal] = useState(''),
    [who, actor] = useState(''),
    [what, action] = useState(''),
    [outcome, success] = useState(''),
    [exception, alternative] = useState('')
  function create() {
    const base = { context: name, source: msg('Process description', language) }
    const step: Item = {
      ...base,
      id: uid(),
      kind: 'step',
      title: msg('Participant action', language),
      text: what,
      links: [],
    }
    const process: Item = {
      ...base,
      id: uid(),
      kind: 'process',
      title: name,
      text: goal,
      links: [{ type: 'contains', to: step.id }],
    }
    save([
      {
        ...base,
        id: uid(),
        kind: 'goal',
        title: msg('Expected result', language),
        text: goal,
        links: [{ type: 'uses', to: process.id }],
      },
      process,
      {
        ...base,
        id: uid(),
        kind: 'actor',
        title: who.trim() || msg('Participant', language),
        text: who,
        links: [{ type: 'acts', to: step.id }],
      },
      step,
      {
        ...base,
        id: uid(),
        kind: 'example',
        title: msg('Typical case', language),
        text: outcome,
        links: [{ type: 'tests', to: step.id }],
      },
      {
        ...base,
        id: uid(),
        kind: 'example',
        title: msg('Exception', language),
        text: exception,
        links: [{ type: 'tests', to: step.id }],
      },
    ])
  }
  return (
    <Dialog title={msg('Describe a process')} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (page < 2) next(page + 1)
          else create()
        }}
      >
        <span className="subtle">
          {page + 1} {msg('of 3 ·')} {steps[page]}
        </span>
        {page === 0 ? (
          <>
            <label>
              {msg('Process name')}{' '}
              <input
                autoFocus
                required
                maxLength={80}
                value={name}
                onChange={(e) => title(e.target.value)}
                placeholder={msg('For example, order pickup')}
              />
            </label>
            <label>
              {msg('Who needs what outcome?')}{' '}
              <textarea
                rows={3}
                required
                maxLength={8000}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder={msg('The customer wants to collect an item without waiting')}
              />
            </label>
          </>
        ) : page === 1 ? (
          <>
            <label>
              {msg('Who performs the action?')}{' '}
              <input
                autoFocus
                maxLength={160}
                value={who}
                onChange={(e) => actor(e.target.value)}
                placeholder={msg('Technician')}
              />
            </label>
            <label>
              {msg('What do they do?')}{' '}
              <textarea
                rows={3}
                maxLength={8000}
                value={what}
                onChange={(e) => action(e.target.value)}
                placeholder={msg('Check the number, hand over the item, and mark the order collected')}
              />
            </label>
          </>
        ) : (
          <>
            <label>
              {msg('What usually happens?')}{' '}
              <textarea
                autoFocus
                rows={3}
                maxLength={8000}
                value={outcome}
                onChange={(e) => success(e.target.value)}
                placeholder={msg(
                  'The order is ready. The item is handed over and the status changes to Collected.',
                )}
              />
            </label>
            <label>
              {msg('What could go differently?')}{' '}
              <textarea
                rows={3}
                maxLength={8000}
                value={exception}
                onChange={(e) => alternative(e.target.value)}
                placeholder={msg(
                  'Another technician has already handed over the item. Duplicate pickup is blocked.',
                )}
              />
            </label>
          </>
        )}
        <small>
          {msg(
            'Six linked items will be saved to the branch. Anything skipped after the first step will stay empty and show up in checks.',
          )}{' '}
        </small>
        <Message error={error} />
        <footer>
          {page > 0 && (
            <button type="button" className="btn" onClick={() => next(page - 1)}>
              {msg('Back')}{' '}
            </button>
          )}
          <button className="btn primary" disabled={busy || !goal.trim() || !name.trim()}>
            {page < 2 ? msg('Next') : msg('Create description')}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
