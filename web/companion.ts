import { msg } from './i18n.ts'
import { graphSchema, type Graph } from '../src/graph.ts'
import { checkSources, presentationSchema } from '../src/presentation.ts'

// This independently authored reading guide is for the first BAAG snapshot,
// which predates the optional presentation field. Never select by name or IDs.
const edition = '6faf1defa7dcf930c275ea02fd6ef2e0235f2576d42fd95678462f7bf122a32e'
const guide = presentationSchema.parse({
  overview: msg(
    'BAAG helps teams describe a product and agree on requirements. The first version also covers plans for prototypes, automated development, and a cloud service.',
  ),
  topics: [
    {
      title: msg('Your team prepares changes. You decide what to accept'),
      stage: 'available',
      outcome: msg(
        'Work on a separate branch alone or with an agent. The map connects processes, screens, and rules. Only the owner can approve a release in the browser.',
      ),
      example: msg(
        'Ask an agent to change a refund policy. It prepares a proposal and sends you a link. Your current requirements stay in effect until you approve it.',
      ),
      items: ['W5', 'W6', 'E2', 'E3', 'E4', 'RL1', 'RL3', 'RL4'],
    },
    {
      title: msg('You decide which models receive data'),
      stage: 'available',
      outcome: msg(
        'The installation owner assigns models to rule comparisons, drafting, and image analysis. External requests require project owner consent and available budget.',
      ),
      example: msg(
        'Switch from Jev to Gemini Decision for rule checks while keeping the image model. Models cannot approve releases.',
      ),
      items: ['E7', 'M1', 'M2', 'M5', 'ON4', 'I1', 'E19'],
    },
    {
      title: msg('Try interface changes in advance'),
      stage: 'planned',
      outcome: msg(
        'Before assembling a candidate the team will show a prototype. Feedback will inform the requirements. Compare dialogues for agent changes and results and latency for query optimizations.',
      ),
      example: msg(
        'Clicking a project name opens a creation form. You try a menu in the prototype and ask to keep the current page open. That requirement becomes an acceptance check.',
      ),
      items: ['W8', 'W9', 'E11', 'RL2', 'V3', 'W18'],
    },
    {
      title: msg('BAAG will coordinate implementation and delivery'),
      stage: 'planned',
      outcome: msg(
        'The system will plan work and match it to capable runners. Production deployment requires separate permission. The specification also covers cloud service and cost tracking.',
      ),
      example: msg(
        'If a test machine is available but no runner may deploy, the system will show where work stopped. Nothing goes to production.',
      ),
      items: ['K2', 'P1', 'W15', 'F3', 'W19', 'W24'],
    },
  ],
  consideration: msg(
    'Should the first requirements already cover prototypes, automated implementation, and cloud service? To include only the editor, return the candidate and ask to separate future features.',
  ),
})
export async function companion(graph: Graph) {
  if (!globalThis.crypto?.subtle) return
  // Normalize property order after storage and transport.
  const bytes = new TextEncoder().encode(JSON.stringify(graphSchema.parse(graph)))
  const sum = await crypto.subtle.digest('SHA-256', bytes)
  const fingerprint = Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, '0')).join('')
  if (fingerprint !== edition) return
  checkSources(guide, graph)
  return guide
}
