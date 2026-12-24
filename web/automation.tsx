import { AgentSelection, covered, describeRef } from './team.tsx'
import type { AgentRef } from '../src/delivery/protocol.ts'
import { useState } from 'react'
import { Box, Monitor } from 'lucide-react'
import { msg } from './i18n.ts'
import type { Status } from '../src/delivery/control.ts'
import type { Control } from '../src/delivery/protocol.ts'
import { isEngine, verifierOf } from '../src/delivery/harness.ts'

type Machine = Status['runners'][number]
import { stages, automationLabel } from './progress.tsx'
export { automationLabel }
const approvalText =
  'Each release you approve starts work and ends with a verified result. Publishing stays with your project. Coding providers may charge your account.'
export function cycleActive(data: Status) {
  const step = data.automation.cycle?.stage
  return step === 'plan' || step === 'build'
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
  const builds = pool.filter((r) => isEngine(r.harness))
  const [refs, setRefs] = useState<AgentRef[]>([])
  const [builder, chooseBuilder] = useState('')
  const [browser, chooseBrowser] = useState('')
  const [extras, include] = useState<string[]>([])
  const [instructions, write] = useState('')
  const selected = builds.find((r) => r.id === builder)
  const testers = pool.filter(
    (r) =>
      r.harness === (selected && isEngine(selected.harness) ? verifierOf(selected.harness) : 'browser'),
  )
  const tester = testers.find((r) => r.id === browser)
  const compatible = builds.filter(
    (r) => r.harness === selected?.harness && r.source === selected?.source && r.id !== builder,
  )
  const backups = [...compatible, ...testers.filter((r) => r.id !== browser)]
  const machines = pool.filter(
    (r) =>
      [builder, browser].includes(r.id) || backups.some((b) => r.id === b.id && extras.includes(b.id)),
  )
  const roles = [
    { icon: Box, name: msg('Development'), key: 'build', detail: a.settings?.builders },
    { icon: Monitor, name: msg('Verification'), key: 'verify', detail: a.settings?.browsers },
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
    if (!selected || !tester) return
    const settings = {
      ...(refs.length ? { agents: refs } : {}),
      builders: [builder, ...compatible.filter((r) => extras.includes(r.id)).map((r) => r.id)],
      browsers: [
        browser,
        ...testers.filter((r) => r.id !== browser && extras.includes(r.id)).map((r) => r.id),
      ],
      instructions: instructions.trim(),
    }
    ask({
      cmd: { op: 'automate', settings, revision: a.revision, consent: true },
      text: [
        msg(approvalText),
        ...pool
          .filter((r) => settings.builders.includes(r.id) || settings.browsers.includes(r.id))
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
        msg('Allow up to three starts per task'),
      ]
        .filter(Boolean)
        .join('\n\n'),
    })
  }
  return (
    <section className="panel stack automation">
      <div className="spread">
        <h2>{msg('Automatic work')}</h2>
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
            <span>{label(a.roles[key])}</span>
            {detail?.map((id) => (
              <small key={id}>{data.runners.find((r) => r.id === id)?.name ?? id.slice(0, 8)}</small>
            ))}
          </div>
        ))}
      </div>
      {(a.enabled ? a.engine === 'local' : selected?.harness === 'local') && (
        <p className="notice warning">
          {msg(
            'The local builder makes a demonstration of the examples in your specification. Choose a coding client or your own agent for an implementation.',
          )}
        </p>
      )}
      {a.enabled && <p>{msg(approvalText)}</p>}
      {c && (
        <div className="cycleState stack" role="status">
          <div className="spread">
            <b>
              R{c.release} · {msg(stages[c.stage])}
            </b>
          </div>
          {warning && <div className="notice warning deliveryNotice">{warning}</div>}
          {owner && isActive && a.replacements.length > 0 && (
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
                        msg(
                          'This runner will take the same role for this and future releases. The source stays fixed. Provider charges may apply.',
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
        </div>
      )}
      {owner && a.enabled && (
        <div className="flow wrap">
          <button
            className="btn"
            onClick={() =>
              ask({
                cmd: { op: 'stopAutomation', revision: a.revision, release: c?.release ?? 0 },
                text: msg('Stop future automatic work and running tasks. Verified results stay.'),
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
          <summary>{msg('Set up work on release')}</summary>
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
                  chooseBrowser('')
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
                {testers.map((r) => (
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
            <AgentSelection data={data} machines={machines} refs={refs} set={setRefs} />
            <button
              className="btn primary"
              disabled={!covered(data, machines, refs) || !selected || !tester}
              onClick={approve}
            >
              {msg('Enable automatic work')}
            </button>
          </div>
        </details>
      )}
    </section>
  )
}
