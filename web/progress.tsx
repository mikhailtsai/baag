import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, Clock3 } from 'lucide-react'
import type { progress } from '../src/delivery/control.ts'
import { api } from './api.ts'
import { msg, type Message } from './i18n.ts'
export const stages: Record<string, Message> = {
  running: 'In progress',
  paused: 'Paused',
  cancelled: 'Cancelled',
  superseded: 'Newer release',
  new: 'New tasks',
  ready: 'Ready to start',
  plan: 'Preparing the work plan',
  build: 'Building and verification',
  verified: 'Result verified',
  stopped: 'Automation stopped',
}
const problems: Record<string, Message> = {
  noAgent: 'No profile selected',
  reviewUnavailable: 'Plan review unavailable. Preview is available. No new tasks can start.',
  plannerUnavailable: 'Planner unavailable. Specifications and history are still available.',
  rejected: 'Plan rejected. The release, tasks or checks do not match.',
  agentUnavailable: 'An agent version has been revoked. Choose a replacement before resuming.',
  needBuilder: 'Waiting for an approved builder.',
  needBrowser: 'Waiting for an available browser or checker.',
  criteria: 'Add 1–3000 test cases in a new release.',
  workBlocked: 'Check the plan, the available capacity and the selected agents.',
  lost: 'The runner stopped responding. Check the machine and confirm cleanup.',
}

export function automationLabel(value: string) {
  const label = problems[value] ?? stages[value]
  return label ? msg(label) : undefined
}
export function ReleaseProgress({ project, open }: { project: string; open: () => void }) {
  const [state, show] = useState<ReturnType<typeof progress> | null>()
  useEffect(() => {
    let mounted = true
    let pending = false
    async function refresh() {
      if (document.hidden || pending) return
      pending = true
      try {
        const data = await api<ReturnType<typeof progress> | null>(
          'projects/' + project + '/delivery/progress',
        )
        if (mounted) show(data)
      } catch {
        if (mounted) show(null)
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = setInterval(refresh, 15000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      mounted = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [project])
  if (!state) return null
  const info = state.issue ? automationLabel(state.issue) : undefined
  const label = automationLabel(state.stage)
  const done = state.stage === 'verified'
  return (
    <button
      className={'deliveryProgress ' + (state.issue ? 'blocked' : done ? 'passed' : '')}
      onClick={open}
    >
      {done ? <CheckCircle2 /> : <Clock3 />}
      <b>R{state.release}</b>
      <span>{info ?? label ?? msg('Implementation')}</span>
      {state.running.state === 'running' && (
        <small>
          {msg('Running version')} ·{' '}
          {state.running.seen!.release ? 'R' + state.running.seen!.release : state.running.seen!.version}
        </small>
      )}
      {state.total > 0 && (
        <b>
          {state.submitted}/{state.total}
        </b>
      )}
      <ArrowRight />
    </button>
  )
}
