import { AgentSelection, covered, describeRef } from './team.tsx'
import type { AgentRef } from '../src/delivery/protocol.ts'
import { useState } from 'react'
import { Box, Monitor, CloudUpload, ArrowUpRight } from 'lucide-react'
import { msg } from './i18n.ts'
import { when } from './api.ts'
import type { Status } from '../src/delivery/control.ts'
import type { Control, AutomationSettings } from '../src/delivery/protocol.ts'

type Machine = Status['runners'][number]
import { stages, automationLabel } from './progress.tsx'
export { automationLabel }
export function cycleActive(data: Status) {
  const step = data.automation.cycle?.stage
  return !!step && step !== 'verified' && step !== 'live' && step !== 'stopped'
}
export function targetLabel(t: NonNullable<Machine['target']>) {
  if ('service' in t) return msg('Application server') + ' · ' + t.origin + ' · ' + t.service
  return t.host + ' · #' + t.project + ' · ' + t.branch + ' → ' + t.origin
}
export function Automation({
  data,
  owner,
  ask,
  label,
}: {
  data: Status
  owner: boolean
  ask: (request: { cmd: Control; text: string }) => void
  label: (key: string) => string
}) {
  const a = data.automation,
    c = a.cycle
  const pool = data.runners.filter((r) => r.phase === 'ready')
  const builds = pool.filter((r) => !['browser', 'devops'].includes(r.harness))
  const browsers = pool.filter((r) => r.harness === 'browser')
  const publishers = pool.filter((r) => r.harness === 'devops' && r.target)
  const [refs, setRefs] = useState<AgentRef[]>([])
  const [builder, chooseBuilder] = useState('')
  const [browser, chooseBrowser] = useState('')
  const [target, chooseTarget] = useState('')
  const [extras, include] = useState<string[]>([])
  const [instructions, write] = useState('')
  const selected = builds.find((r) => r.id === builder)
  const tester = browsers.find((r) => r.id === browser)
  const publisher = publishers.find((r) => r.id === target)
  const destination: AutomationSettings['destination'] | undefined =
    target === 'verification'
      ? { kind: 'verification' }
      : target === 'studio' && a.builtIn
        ? { kind: 'studio', origin: a.builtIn }
        : publisher?.target
          ? 'service' in publisher.target
            ? { kind: 'service', runner: publisher.id, target: publisher.target }
            : { kind: 'gitlab', runner: publisher.id, target: publisher.target }
          : undefined
  const compatible = builds.filter(
    (r) => r.harness === selected?.harness && r.source === selected?.source && r.id !== builder,
  )
  const backups = [...compatible, ...browsers.filter((r) => r.id !== browser)]
  const machines = pool.filter(
    (r) =>
      [builder, browser, target].includes(r.id) ||
      backups.some((b) => r.id === b.id && extras.includes(b.id)),
  )
  const outdated =
    destination?.kind === 'service' &&
    [selected, tester, ...backups.filter((r) => extras.includes(r.id))].some((r) => r && !r.app)
  const roles = [
    { icon: Box, name: msg('Development'), key: 'build', detail: a.settings?.builders },
    { icon: Monitor, name: msg('Browser tests'), key: 'verify', detail: a.settings?.browsers },
    {
      icon: CloudUpload,
      name: msg('Deployment'),
      key: 'deploy',
      detail:
        a.settings && 'runner' in a.settings.destination ? [a.settings.destination.runner] : undefined,
    },
  ] as const
  const describe = (r: Machine) =>
    r.name + ' · ' + r.harness + (r.model ? ' · ' + r.model : '') + ' · ' + r.id.slice(0, 8)
  const [replacement, chooseReplacement] = useState('')
  const pair = a.replacements.find((p) => p.from + '-' + p.to === replacement)
  const substitute = pool.find((r) => r.id === pair?.to)
  const prevName = (id: string) => data.runners.find((r) => r.id === id)?.name ?? id.slice(0, 8)
  const reason = c?.reason
  const warning = reason && (automationLabel(reason) ?? label(reason))
  const isActive = cycleActive(data)
  function approve() {
    if (!selected || !tester || !destination) return
    const settings = {
      ...(refs.length ? { agents: refs } : {}),
      builders: [builder, ...compatible.filter((r) => extras.includes(r.id)).map((r) => r.id)],
      browsers: [
        browser,
        ...browsers.filter((r) => r.id !== browser && extras.includes(r.id)).map((r) => r.id),
      ],
      destination,
      instructions: instructions.trim(),
    }
    ask({
      cmd: { op: 'automate', settings, revision: a.revision, consent: true },
      text: [
        destination.kind === 'verification'
          ? msg('Approval starts work and browser checks only. Coding providers may charge your account.')
          : msg(
              'Each future release you approve starts work, browser checks and deployment without further prompts.',
            ),
        ...pool
          .filter(
            (r) =>
              settings.builders.includes(r.id) || settings.browsers.includes(r.id) || r.id === target,
          )
          .map((r) => [describe(r), r.guidance].filter(Boolean).join('\n')),
        selected.repository &&
          [
            selected.repository.name,
            selected.repository.base,
            selected.repository.adapter,
            selected.repository.files.map((f) => f.path).join(', '),
          ]
            .filter(Boolean)
            .join('\n'),
        ...refs.map(describeRef),
        settings.instructions,
        destination.kind === 'verification'
          ? msg('Through verification only')
          : destination.kind === 'studio'
            ? destination.origin
            : targetLabel(destination.target),
        destination.kind === 'verification'
          ? msg('Allow up to three starts per task')
          : destination.kind === 'service'
            ? msg(
                'This runs server logic with private per-browser storage. Up to three starts per task. Coding providers receive project contents and previous source and may charge your account.',
              )
            : msg(
                'Visitors can read every published file. Up to three starts per task. Coding providers can receive project content and charge your account.',
              ),
      ]
        .filter(Boolean)
        .join('\n\n'),
    })
  }
  return (
    <section className="panel stack automation">
      <div className="spread">
        <h2>{msg('Automatic delivery')}</h2>
        <span className={'pill ' + (a.enabled ? 'ready' : '')}>
          {a.enabled ? msg('On release') : msg('Manual mode')}
        </span>
      </div>
      <div className="roleGrid">
        {roles.map(({ icon: Icon, name, key, detail }) => (
          <div key={key} className={a.roles[key]}>
            <strong className="flow">
              <Icon size={16} />
              {name}
            </strong>
            <span>
              {a.roles[key] === 'disabled' ? msg('Through verification only') : label(a.roles[key])}
            </span>
            {detail?.map((id) => (
              <small key={id}>{data.runners.find((r) => r.id === id)?.name ?? id.slice(0, 8)}</small>
            ))}
            {key === 'deploy' && a.kind === 'studio' && <small>{msg('Product website')}</small>}
          </div>
        ))}
      </div>
      {(a.enabled ? a.engine === 'local' : selected?.harness === 'local') && (
        <p className="notice warning">
          {msg(
            'The local builder publishes a demonstration of the examples in your specification. Choose Pi or Claude Code to generate an implementation.',
          )}
        </p>
      )}
      {a.kind === 'service' && (
        <p>
          {msg('Application server')} ·{' '}
          {msg(
            'Progress is stored separately for each browser. Keep the product service and its database running.',
          )}
        </p>
      )}
      {a.enabled && (
        <p>
          {a.kind === 'verification'
            ? msg(
                'Approval starts work and browser checks only. Coding providers may charge your account.',
              )
            : msg(
                'Each future release you approve starts work, browser checks and deployment without further prompts.',
              )}
        </p>
      )}
      {c && (
        <div className="cycleState stack" role="status">
          <div className="spread">
            <b>
              R{c.release} ·{' '}
              {c.stage === 'live' && !a.observed
                ? msg('Last deployment. Current status unknown.')
                : msg(stages[c.stage])}
            </b>
            {c.agent && (
              <small>
                {msg('Deployment')} · {describeRef(c.agent)}
              </small>
            )}
            {c.observed && <small>{when(c.observed)}</small>}
          </div>
          {!!c.history?.length && (
            <details>
              <summary>
                {msg('Deployment')} · {msg('Attempt history')} · {c.history.length}
              </summary>
              {c.history.map((h) => (
                <div className="teamRow" key={h.generation}>
                  <small>
                    {when(h.ended)} · {h.agent && describeRef(h.agent)} {h.runner}
                  </small>
                  {h.failure ? label(h.failure) : <code>{h.digest}</code>}
                </div>
              ))}
            </details>
          )}
          {warning && (
            <div className="notice warning deliveryNotice">
              {warning}
              {c.retryAt && (
                <div>
                  {msg('Next attempt')} · {when(c.retryAt)}
                </div>
              )}
            </div>
          )}
          {owner && isActive && a.replacements.length > 0 && !data.site.until && (
            <div className="stack">
              <label>
                {msg('Replace runner')}
                <select value={replacement} onChange={(e) => chooseReplacement(e.target.value)}>
                  <option value="">{msg('Select a runner')}</option>
                  {a.replacements.map(({ from, to }) => (
                    <option key={from + to} value={from + '-' + to}>
                      {prevName(from)} → {describe(pool.find((r) => r.id === to)!)}
                    </option>
                  ))}
                </select>
              </label>
              {pair && substitute && (
                <button
                  className="btn"
                  onClick={() =>
                    ask({
                      cmd: { op: 'replaceRunner', release: c.release, revision: a.revision, ...pair },
                      text: [
                        'R' + c.release,
                        prevName(pair.from) + ' → ' + describe(substitute),
                        substitute.guidance,
                        substitute.target && targetLabel(substitute.target),
                        msg(
                          'This runner will take the same role for this and future releases. The source and destination stay fixed. Provider charges may apply.',
                        ),
                      ]
                        .filter(Boolean)
                        .join('\n\n'),
                    })
                  }
                >
                  {msg('Replace runner')}
                </button>
              )}
            </div>
          )}
          {owner &&
            reason &&
            !c.working &&
            !data.site.until &&
            isActive &&
            ['install', 'deploy'].includes(c.stage) &&
            !['needBrowser', 'needPublisher', 'targetChanged'].includes(reason) && (
              <button
                className="btn"
                onClick={() =>
                  ask({
                    cmd: { op: 'retryDelivery', release: c.release, revision: a.revision },
                    text:
                      'R' +
                      c.release +
                      ' · ' +
                      a.origin +
                      '\n' +
                      msg('Retry this step with the same verified build. No new development tasks.'),
                  })
                }
              >
                {msg('Retry this step')}
              </button>
            )}
        </div>
      )}
      {a.origin && (
        <div className="spread">
          <a className="textBtn" href={a.origin} target="_blank" rel="noreferrer">
            {a.origin} <ArrowUpRight size={14} />
          </a>
        </div>
      )}
      {owner && a.enabled && (
        <div className="flow wrap">
          <button
            className="btn"
            onClick={() =>
              ask({
                cmd: { op: 'stopAutomation', revision: a.revision, release: c?.release ?? 0 },
                text: msg(
                  'Stop future automatic work and pending deployment. An external request already sent may still complete. Published files stay online.',
                ),
              })
            }
          >
            {msg('Turn off automation')}
          </button>
          {a.settings?.agents && (
            <p>
              {msg('Agent versions')} · {a.settings.agents.map(describeRef).join(', ')}
            </p>
          )}
          {!!a.unavailable?.length && (
            <p className="notice warning">
              {msg('An agent version has been revoked. Choose a replacement before resuming.')}
            </p>
          )}
          {a.settings?.instructions && (
            <details>
              <summary>{msg('Builder instructions')}</summary>
              <p>{a.settings.instructions}</p>
            </details>
          )}
        </div>
      )}
      {owner && !a.enabled && (
        <details>
          <summary>{msg('Set up delivery on release')}</summary>
          <div className="stack">
            <p>
              {msg(
                'Pair runners below, then select who can process future releases. A busy or offline runner can rejoin later.',
              )}
            </p>
            <label>
              {msg('Build runner')}
              <select
                value={builder}
                onChange={(e) => {
                  chooseBuilder(e.target.value)
                  include([])
                }}
              >
                <option value="">{msg('Select a runner')}</option>
                {builds.map((r) => (
                  <option key={r.id} value={r.id}>
                    {describe(r)}
                  </option>
                ))}
              </select>
            </label>
            {selected?.repository && (
              <small>
                {selected.repository.name} · {selected.repository.base} ·{' '}
                {selected.repository.files.map((f) => f.path).join(', ')}
              </small>
            )}
            {selected?.harness === 'local' ? (
              <small>
                {selected.repository?.adapter
                  ? msg('The selected offline builder compiles committed sources without a model.')
                  : msg('The example renders the specification’s scenarios without a model.')}
              </small>
            ) : (
              <label>
                {msg('Builder instructions')}
                <textarea
                  rows={2}
                  maxLength={2000}
                  placeholder={msg('Optional project conventions. Never include credentials.')}
                  value={instructions}
                  onChange={(e) => write(e.target.value)}
                />
              </label>
            )}
            <label>
              {msg('Test runner')}
              <select value={browser} onChange={(e) => chooseBrowser(e.target.value)}>
                <option value="">{msg('Select a runner')}</option>
                {browsers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {describe(r)}
                  </option>
                ))}
              </select>
            </label>
            {builder && browser && backups.length > 0 && (
              <details>
                <summary>{msg('Backup runners')}</summary>
                {backups.map((r) => (
                  <label className="flow" key={r.id}>
                    <input
                      type="checkbox"
                      checked={extras.includes(r.id)}
                      onChange={(e) =>
                        include(e.target.checked ? [...extras, r.id] : extras.filter((id) => id !== r.id))
                      }
                    />
                    {describe(r)}
                  </label>
                ))}
              </details>
            )}
            <label>
              {msg('Deployment target')}
              <select value={target} onChange={(e) => chooseTarget(e.target.value)}>
                <option value="">{msg('Select a target')}</option>
                <option value="verification">{msg('Through verification only')}</option>
                {a.builtIn && <option value="studio">{a.builtIn}</option>}
                {publishers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {'service' in r.target! ? msg('Application server') : 'GitLab'} ·{' '}
                    {r.target!.origin}
                  </option>
                ))}
              </select>
            </label>
            {target !== 'verification' && !a.builtIn && !publishers.length && (
              <p className="notice warning">
                {msg('Connect a DevOps runner or set up a separate product website on the server.')}
              </p>
            )}
            {publisher?.target && <small>{targetLabel(publisher.target)}</small>}
            {destination?.kind === 'service' && (
              <p className="notice deliveryNotice">
                {selected?.repository
                  ? msg('Use a builder without a Git selection for a server application.')
                  : outdated
                    ? msg('Update and pair the build and browser runners with application support.')
                    : msg(
                        'The app runs at its own address with a private SQLite database. Each visitor keeps their own progress in this browser.',
                      )}
              </p>
            )}
            <AgentSelection data={data} machines={machines} refs={refs} set={setRefs} />
            <button
              className="btn primary"
              disabled={
                !covered(data, machines, refs) ||
                !selected ||
                !tester ||
                !destination ||
                outdated ||
                !!(selected.repository && destination.kind === 'service')
              }
              onClick={approve}
            >
              {msg('Enable automatic delivery')}
            </button>
          </div>
        </details>
      )}
    </section>
  )
}
