import type { Graph } from '../src/graph.ts'
import type { Scene } from '../src/tour.ts'
import { msg } from './i18n.ts'

// These illustrative choices describe AC13 and AC50. The first scene still
// reads the actual permission cells. Only use after companion verifies R1.
export function firstEdition(graph: Graph, scenes: Scene[]): Scene[] {
  const item = (id: string) => graph.find((n) => n.id === id)!
  const permissions = scenes.find((s) => s.item.id === 'AC11' && s.kind === 'table')!
  const labels = [msg('Editor'), msg('Viewer'), msg('MCP agent|role'), msg('Owner')]
  const details = [
    msg('This person can prepare changes and send the link to the owner.'),
    msg('This person can read the proposal and compare versions.'),
    msg('An agent can prepare the release. Even the owner’s token cannot approve it.'),
    msg('Only the owner can approve in the browser. Opening the link alone does nothing.'),
  ]
  const branch = item('AC13'),
    runner = item('AC50')
  return [
    {
      ...permissions,
      title: msg('Who can approve the release?'),
      prompt: msg('Your agent sends a link to the proposed release. Choose who opens it.'),
      options: permissions.options.map((option, i) => ({
        ...option,
        label: labels[i],
        outcome: details[i],
        headline: i === 3 ? msg('Can approve in the browser') : msg('Cannot approve'),
        evidence: option.label + ' → ' + option.outcome,
      })),
    },
    {
      kind: 'choice',
      item: branch,
      title: msg('What if someone edits the draft?'),
      prompt: msg(
        'You are reviewing a candidate. A teammate saves an edit. Pick the branch they change.',
      ),
      options: [
        {
          label: msg('Included branch'),
          source: branch,
          outcome: msg('The candidate is out of date. Assemble a new one and review it again.'),
        },
        {
          label: msg('Unrelated branch'),
          source: branch,
          outcome: msg('The candidate stays ready. Your teammate’s change is outside this release.'),
        },
      ],
    },
    {
      kind: 'choice',
      item: runner,
      title: msg('Can deployment start?'),
      planned: true,
      prompt: msg('Two tasks need a browser at the same time. How many sessions are free?'),
      options: [
        {
          label: msg('One session'),
          source: runner,
          outcome: msg('The group waits. No partial reservation is made and production stays unchanged.'),
        },
        {
          label: msg('Two sessions'),
          source: runner,
          outcome: msg(
            'Both slots can be reserved together. Other release checks and permissions still apply.',
          ),
        },
      ],
    },
    ...scenes.filter((s) => s.kind === 'process'),
  ]
}
