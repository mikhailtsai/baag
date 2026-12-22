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
  build: 'Build and browser tests',
  install: 'Checking the installed copy',
  deploy: 'Production deployment',
  observe: 'Verifying the website',
  live: 'Deployment verified',
  verified: 'Build verified, publication disabled',
  stopped: 'Automation stopped',
}
const problems: Record<string, Message> = {
  serviceUnavailable:
    'No recent confirmation from the product. Check the application server and its DevOps runner.',
  schemaConflict:
    'This update would remove a field or change its type. Preserve existing data fields in the next release.',
  serviceConflict:
    'The product version or installation changed. Compare the running version before deploying.',
  serviceCheck: 'Server actions did not match the approved examples. Check the application logic.',
  noAgent: 'No profile selected',
  reviewUnavailable: 'Plan review unavailable. Preview is available. No new tasks can start.',
  plannerUnavailable: 'Planner unavailable. Specifications and history are still available.',
  rejected: 'Plan rejected. The release, tasks or checks do not match.',
  agentUnavailable: 'An agent version has been revoked. Choose a replacement before resuming.',
  needBuilder: 'Waiting for an approved builder.',
  needBrowser: 'Waiting for an available browser.',
  needPublisher: 'Waiting for the selected DevOps runner.',
  gitlabDenied: 'GitLab denied deployment (403). Check the project role and protected branch rules.',
  gitlabAuth: 'GitLab rejected the token (401). Replace it on the DevOps machine.',
  gitlabRejected: 'GitLab rejected the write. Check the project, branch and token permissions.',
  gitlabUnavailable:
    'Could not confirm the GitLab request. The runner will check the remote file before writing.',
  gitlabConflict: 'The deployment project contains a different or newer package. Check the target.',
  siteUnconfirmed: 'The release is not visible at the product address. Check the pipeline and site.',
  deployConfig: 'Check the DevOps configuration, file permissions and local token.',
  installationFailed:
    'Installation was not verified. Check the browser and the last installation result.',
  targetChanged: 'The target changed. Automatic deployment cannot overwrite it.',
  criteria: 'Add 1–128 test cases in a new release.',
  deliveryBlocked: 'Check the installation, available capacity and package integrity.',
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
  const label =
    state.stage === 'live' && !state.observed
      ? msg('Last deployment. Current status unknown.')
      : automationLabel(state.stage)
  const done = state.observed || state.stage === 'verified'
  return (
    <button
      className={'deliveryProgress ' + (state.issue ? 'blocked' : done ? 'passed' : '')}
      onClick={open}
    >
      {done ? <CheckCircle2 /> : <Clock3 />}
      <b>R{state.release}</b>
      <span>{info ?? label ?? msg('Implementation')}</span>
      {state.total > 0 && (
        <b>
          {state.submitted}/{state.total}
        </b>
      )}
      <ArrowRight />
    </button>
  )
}
