import { useMemo, useState } from 'react'
import { ArrowRight, CheckCircle2, Circle, ChevronDown } from 'lucide-react'
import { areaOutline, type RuleView } from '../src/outline.ts'
import { readingPlan, type ReadArea } from '../src/reading.ts'
import type { Graph, Item } from '../src/graph.ts'
import { releaseGraph, type Candidate, type Project } from '../src/workflow.ts'
import { when, words } from './api.ts'
import { msg } from './i18n.ts'
import { Changes } from './review.tsx'
import { Details } from './table.tsx'
import { labels } from './terms.ts'
import { RichText } from './text.tsx'
import { Group, Rows, Tag } from './ui.tsx'
import './reading.css'

type Open = (id: string) => void
const nameOf = (a: ReadArea) =>
  a.generic === 'shared' ? msg('Shared items') : a.generic ? labels[a.generic] : a.name

function Name({ n, open, who }: { n: Item; open: Open; who?: string }) {
  return (
    <button type="button" className="textBtn" onClick={() => open(n.id)}>
      <Tag kind={n.kind} iconOnly />
      <strong>{n.title}</strong>
      {who && <small>{who}</small>}
    </button>
  )
}
function Text({ n, graph, open, who }: { n: Item; graph: Graph; open: Open; who?: string }) {
  return (
    <div className="readItem">
      <Name {...{ n, open, who }} />
      <RichText text={n.text} pick={open} />
      <Details item={n} graph={graph} />
    </div>
  )
}
function Examples({ items, graph, open }: { items: Graph; graph: Graph; open: Open }) {
  if (!items.length) return null
  return (
    <Group title={msg('Examples')} count={items.length}>
      {() => <Rows items={items}>{(n) => <Text key={n.id} {...{ n, graph, open }} />}</Rows>}
    </Group>
  )
}
// The whole text of an area in the order of its processes. Processes can
// share a step and steps a rule. The text stands at the first place, and later
// only the name.
export function AreaText({ area, graph, open }: { area: ReadArea; graph: Graph; open: Open }) {
  const { processes, rules, others, first } = useMemo(() => {
    const { rest, ...outline } = areaOutline(graph, area.items)
    const first = new Map<Item, Item | undefined>()
    const place = (at: Item | undefined, list: RuleView[]) => {
      for (const { rule } of list) if (!first.has(rule)) first.set(rule, at)
    }
    for (const { process, steps: own, rules } of outline.processes) {
      place(process, rules)
      for (const { step, rules } of own) {
        if (!first.has(step)) first.set(step, process)
        place(step, rules)
      }
    }
    place(undefined, outline.rules)
    return { ...outline, first, others: rest.filter((n) => n !== area.root) }
  }, [graph, area])
  const common = { graph, open }
  const ruleTexts = (at: Item | undefined, list: RuleView[]) => (
    <Rows items={list}>
      {({ rule, examples }) =>
        first.get(rule) === at ? (
          <div key={rule.id}>
            <Text n={rule} {...common} />
            <Examples items={examples} {...common} />
          </div>
        ) : (
          <Name key={rule.id} n={rule} open={open} />
        )
      }
    </Rows>
  )
  return (
    <div className="stack">
      {area.root && <RichText text={area.root.text} pick={open} />}
      <Rows items={processes}>
        {({ process, steps, rules, examples }) => (
          <section key={process.id} className="readProcess">
            <Text n={process} {...common} />
            {ruleTexts(process, rules)}
            <Examples items={examples} {...common} />
            <Rows items={steps}>
              {({ step, actors, rules, examples }) =>
                first.get(step) === process ? (
                  <div key={step.id} className="readStep">
                    <Text n={step} who={actors.map((a) => a.title).join(', ')} {...common} />
                    {ruleTexts(step, rules)}
                    <Examples items={examples} {...common} />
                  </div>
                ) : (
                  <Name key={step.id} n={step} open={open} />
                )
              }
            </Rows>
          </section>
        )}
      </Rows>
      {ruleTexts(undefined, rules)}
      {others.length > 0 && (
        <Group
          title={msg('Everything else in this area')}
          count={others.length}
          open={!processes.length && !rules.length}
        >
          {() => <Rows items={others}>{(n) => <Text key={n.id} n={n} {...common} />}</Rows>}
        </Group>
      )}
    </div>
  )
}

export const useReading = (p: Project, c: Candidate) => useMemo(() => readingPlan(p, c), [p, c])

// A large version is read area by area, over several days if needed. The marks
// help the owner to continue. The approval still covers the whole version.
export function Reading({
  p,
  c,
  open,
  mark,
  busy,
}: {
  p: Project
  c: Candidate
  open: Open
  mark?: (area: string, read: boolean) => Promise<boolean>
  busy: boolean
}) {
  const areas = useReading(p, c)
  const [active, show] = useState<string>()
  const before = useMemo(() => releaseGraph(p, c.base), [p, c.base])
  if (areas.length < 2) return null
  const done = areas.filter((a) => a.read).length
  return (
    <section className="panel stack readingPlan">
      <div className="spread wrap">
        <h3>{c.base ? msg('Read the changes by area') : msg('Read the version by area')}</h3>
        <span className="pill">
          {msg('Read|progress')} {done} / {areas.length}
        </span>
      </div>
      <progress value={done} max={areas.length} aria-label={msg('Read|progress')} />
      <small>
        {msg(
          'Mark what you have read. A mark stays while the area does not change, also in the next candidate. You approve the whole version at once.',
        )}
      </small>
      {areas.map((a, i) => {
        const opened = active === a.key
        const next = areas.slice(i + 1).find((x) => !x.read) ?? areas.find((x) => !x.read && x !== a)
        return (
          <div key={a.key} className={'readArea' + (opened ? ' opened' : '')} id={'read-' + i}>
            <button type="button" aria-expanded={opened} onClick={() => show(opened ? undefined : a.key)}>
              {a.read ? <CheckCircle2 className="green" /> : <Circle />}
              <span>
                <strong>{nameOf(a)}</strong>
                <small>
                  {c.base
                    ? words(a.changes.length, msg('edit'), msg('edits'), msg('edits|many'))
                    : words(a.items.length, msg('item'), msg('items'), msg('items|many'))}
                  {a.read && ' · ' + msg('Read|state') + ' ' + when(a.read.time)}
                </small>
              </span>
              <ChevronDown />
            </button>
            {opened && (
              <div className="stack">
                {c.base ? (
                  <Changes before={before} after={c.graph} focused={a.changes} />
                ) : (
                  <AreaText area={a} graph={c.graph} open={open} />
                )}
                {mark && (
                  <div className="flow wrap">
                    {a.read ? (
                      <button className="btn" disabled={busy} onClick={() => void mark(a.key, false)}>
                        {msg('Take the mark off')}
                      </button>
                    ) : (
                      <button
                        className="btn primary"
                        disabled={busy}
                        onClick={() =>
                          void mark(a.key, true).then((saved) => {
                            if (!saved) return
                            show(next?.key)
                            document.getElementById('read-' + i)?.scrollIntoView({ block: 'start' })
                          })
                        }
                      >
                        {next ? msg('I have read it, next area') : msg('I have read it')}
                        <ArrowRight />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}
