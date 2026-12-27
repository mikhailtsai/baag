import type { Check } from './gaps.ts'
import { kinds, labels, pairRules, relations, type Kind, type Relation } from './graph.ts'

// The complete list for authors who cannot see the editor. A test compares it
// with the messages of the checks, so a new check cannot stay unexplained.
type Need = { message: string; rule: string }
const need = (message: string, rule: string): Need => ({ message, rule })

const project = [
  need('Describe the product goal', 'At least one goal.'),
  need('Add a process with steps', 'At least one process.'),
  need('Name at least one actor', 'At least one actor.'),
  need('Add an example with an expected result', 'At least one example.'),
]
const every = [
  need('Description required', 'Every item has a text.'),
  need('Link to missing item ', 'A link leads to an item of the same version.'),
  need('Self-reference or duplicate link', 'No link to itself. One link of a type to one item.'),
  need('Link not allowed here «', 'Some links connect only certain kinds, see links.'),
  need('Containment cycle through «', 'contains never leads back to the same item.'),
  need(
    'Link in the text to missing item ',
    'A link #item=ID in a text or a note names an existing item.',
  ),
  need(
    'This needs a planned item «',
    'An item without later does not apply, read, change, test or show one with later: true.',
  ),
  need(
    'Without the planned items · ',
    'What this list requires is also there without the items that have later: true.',
  ),
  need(
    'Unfinished text «',
    'No unfinished text in a title, a text or a choice: TODO, TBD, FIXME, XXX, ???, “to be decided”, “to be defined”, “to be confirmed”, “ask”, “check with” or “clarify with” “the customer” or “the client”, «уточнить у заказчика», «уточнить у клиента», «уточнить у владельца», «будет уточнено», «нужно уточнить», «надо уточнить». Ask with the question operation instead.',
  ),
]
const table = [
  need('Only rules support decision tables', 'Only a rule or a constraint has table or conditions.'),
  need('The table must cover the outer intervals', 'The first row has min null and the last max null.'),
  need('Empty interval in row «', 'min is less than max, or equal with both ends included.'),
  need(
    'Overlapping conditions «',
    'A value belongs to one row only. One of two neighbors includes the edge.',
  ),
  need('Missing case between «', 'Rows follow each other without a hole, also exactly at the edge.'),
  need('Duplicate row ID', 'Row IDs are unique in a table.'),
  need('Duplicate interval identifier', 'Row IDs are unique in a table.'),
  need(
    'Select the credit interval and the unit min or мин',
    'cancellation names a row of a table in minutes, with the unit min or мин.',
  ),
  need('Missing numeric example for «', 'Every table row has an example with sample inside this row.'),
  need(
    'Keep either the ranges or the table of several facts',
    'A rule has either table, for one number, or conditions, for several facts.',
  ),
  need('Two facts in the table have the same name', 'Fact IDs and names are unique in a table.'),
  need(
    'The table row uses an unknown fact or value «',
    'when names only facts of the table. A fact with values takes a list of them, a number takes a range.',
  ),
  need('The table has too many combinations to check', 'Split a rule with too many combinations.'),
  need('The table has no answer for · ', 'Every combination of facts has a row.'),
  need(
    'Two rows answer «',
    'No combination of facts has two rows. If the first matching row from the top decides, say so with first: true.',
  ),
  need(
    'This row never decides, earlier rows answer first «',
    'With first: true every row is the first match for some combination.',
  ),
  need(
    'Missing example for the table row «',
    'Every conditions row has an example with facts that this row decides.',
  ),
  need(
    'Add an example that tests this',
    'Without table and conditions, at least one example links here with tests.',
  ),
]
const blocking: Partial<Record<Kind, Need[]>> = {
  context: [
    need(
      'A module must be a project context containing at least one area',
      'module is only for a context that contains a domain and is not inside a domain.',
    ),
  ],
  term: [need('This term already exists in this context', 'A term name is unique in its context.')],
  goal: [
    need(
      'Link the goal to a process or constraint',
      'A link from the goal to a process or constraint, usually uses. ref only explains and does not count.',
    ),
  ],
  process: [
    need('Add a step to this process', 'The process contains at least one step.'),
    need(
      'The process never ends after the step «',
      'From every step next leads to an end: a step without next, or one that leads out of the process.',
    ),
  ],
  step: [
    need('A process must contain this step', 'A process links here with contains.'),
    need(
      'Say who performs this step',
      'An actor links here with acts. Add the link to the actor with link in patch or in edits of save.',
    ),
    need(
      'This step leads only to a planned step «',
      'A built step does not depend on planned steps alone.',
    ),
  ],
  rule: table,
  constraint: table,
  example: [
    need('Select a step, rule or constraint to test', 'The example links to one with tests.'),
    need('Only examples can have scenario actions', 'choices is only for examples.'),
    need('Duplicate scenario action', 'Labels of choices are unique in an example.'),
    need(
      'Link the action to the rule or step being tested',
      'source of a choice is an item that this example tests.',
    ),
    need(
      'A scenario path needs a Uses link to each step',
      'The example links to each step of path with uses.',
    ),
    need('Missing process transition · ', 'Each step of path follows the previous one through next.'),
    need(
      'Link the numeric example to a rule table with Tests',
      'sample names a rule with table that this example tests.',
    ),
    need(
      'Link the example to a rule table with Tests',
      'facts names a rule with conditions that this example tests.',
    ),
    need(
      'Give the example a value for every fact of the table',
      'facts has a value of the right type for each fact and no others.',
    ),
    need(
      'Link the example to a rule or constraint with Tests',
      'assertions name a cell of a Markdown table in a rule that this example tests.',
    ),
  ],
}
const computed = [
  'If sample, facts or an assertion expects another result than the rule gives, the release is blocked too. expected repeats the result of the row word for word.',
]
// Advice never blocks a release. The owner sees what stays open.
const advice: Record<Check, { kinds: Kind[]; rule: string }> = {
  unreachable: {
    kinds: ['step'],
    rule: 'Every step has an incoming next, except the first one that the process contains.',
  },
  unused: {
    kinds: ['rule', 'constraint'],
    rule: 'A step, process, screen or data item links to the rule with applies.',
  },
  hidden: { kinds: ['screen'], rule: 'The screen names who can open it with visibleTo.' },
  unwritten: {
    kinds: ['object'],
    rule: 'If a step links to the data with reads, some step links to it with changes.',
  },
  idle: {
    kinds: ['actor'],
    rule: 'The actor has acts or observes, or a screen links to it with visibleTo, or an exchange with sender or recipient.',
  },
  duplicate: {
    kinds: kinds.filter((k) => k !== 'term'),
    rule: 'A title is unique among items of the same kind and context. Letter case and spaces do not count. Give items of different areas their own context.',
  },
  boundary: {
    kinds: ['rule', 'constraint'],
    rule: 'Every edge between table rows has an example exactly on it.',
  },
  number: {
    kinds: ['rule', 'constraint'],
    rule: 'A time in the text of a rule with a table in time units is an edge of this table, or of a rule that this one links to or names in its text with #item=ID. For a time that only explains, use accepted.',
  },
  loose: {
    kinds: ['example'],
    rule: 'An example that tests only rules with table or conditions has sample or facts. Choices and assertions are enough too.',
  },
  exception: {
    kinds: ['process'],
    rule: 'The process shows a second outcome. Either a step has next to two different steps. Or an example has choices, or two examples have different results, where these examples test a step of the process or a rule that the process or its steps apply. Two examples in words always count as different.',
  },
  screen: { kinds: ['screen', 'exchange'], rule: 'A project with steps has a screen or an exchange.' },
}

export const explainedMessages = () =>
  [project, every, ...Object.values(blocking)].flat().map((n) => n.message)

export function requirements(only?: Kind) {
  const shown = only ? [only] : [...kinds]
  const pairs = Object.entries(pairRules) as [Relation, [Kind[], Kind[]]][]
  const free = (Object.keys(relations) as Relation[]).filter((r) => !pairRules[r])
  // A rule and a constraint follow the same list, so it is given once.
  const list = (kind: Kind) =>
    kind === 'constraint' && !only
      ? { sameAs: 'rule' }
      : {
          blocks: blocking[kind] ?? [],
          advice: Object.entries(advice).flatMap(([check, a]) =>
            a.kinds.includes(kind) && check !== 'duplicate' ? [{ check, rule: a.rule }] : [],
          ),
        }
  return {
    project,
    everyItem: { blocks: every, advice: [{ check: 'duplicate', rule: advice.duplicate.rule }] },
    exactExamples: computed,
    kinds: shown.map((kind) => ({
      kind,
      name: labels[kind],
      ...list(kind),
      links: {
        from: pairs.flatMap(([type, [from, to]]) => (from.includes(kind) ? [{ type, to }] : [])),
        into: pairs.flatMap(([type, [from, to]]) => (to.includes(kind) ? [{ type, from }] : [])),
      },
    })),
    links: {
      anyKinds: free,
      guidance:
        'The item that is named first stores the link: the actor stores acts, the example stores tests.',
    },
    guidance:
      'message is how the check reports the point, sometimes followed by details. blocks must be fixed before a release. advice can stay with accepted [{check, reason}] on the item, with the author’s reason. Text sizes and table sizes are in the input schema of prepare.',
  }
}
