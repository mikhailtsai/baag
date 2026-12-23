import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Plus, Trash2 } from 'lucide-react'
import {
  actorNamed,
  describeProcess,
  emptyAnswers,
  emptyStep,
  emptyTrouble,
  filledSteps,
  people,
  placed,
  type Answers,
} from '../src/guide.ts'
import type { Graph } from '../src/graph.ts'
import { msg, type Language, type Message as Key } from './i18n.ts'
import { Dialog, Message } from './ui.tsx'

const pages = [
  'name',
  'goal',
  'frame',
  'steps',
  'people',
  'trouble',
  'rule',
  'example',
  'preview',
] as const
type Page = (typeof pages)[number]
const questions: Record<Page, Key> = {
  name: 'What do you want to describe?',
  goal: 'What should it change for people?',
  frame: 'When does it start and when is it finished?',
  steps: 'What happens, step by step?',
  people: 'Who are these people?',
  trouble: 'What can go wrong?',
  rule: 'Is there a rule that decides?',
  example: 'Tell one real case',
  preview: 'Is this how it works?',
}

// The process as the author will see it after saving.
function Diagram({ answers, graph }: { answers: Answers; graph: Graph }) {
  const steps = filledSteps(answers)
  return (
    <ol className="guideDiagram" aria-label={msg('Diagram')}>
      {steps.map((s) => {
        const troubles = answers.troubles.filter(
          (t) => placed(answers, t.step) === s.id && t.situation.trim(),
        )
        const chosen =
          graph.find((n) => n.id === answers.rule.existing)?.title ?? answers.rule.title.trim()
        const rule = placed(answers, answers.rule.step) === s.id && chosen
        return (
          <li key={s.id}>
            <div className="guideStep">
              <small>{s.who.trim() || msg('Nobody named yet')}</small>
              <b>{s.title}</b>
              {s.result && <span>{s.result}</span>}
              {rule && (
                <small>
                  {msg('Decides')} · {rule}
                </small>
              )}
            </div>
            {troubles.map((t) => {
              const to = steps.findIndex((x) => x.id === t.to)
              return (
                <div className="guideTrouble" key={t.id}>
                  <b>{t.situation}</b>
                  {t.outcome && <span>{t.outcome}</span>}
                  {to >= 0 && t.to !== s.id && (
                    <small>
                      → {to + 1}. {steps[to].title}
                    </small>
                  )}
                </div>
              )
            })}
          </li>
        )
      })}
    </ol>
  )
}

export function Process({
  graph,
  language,
  memory,
  close,
  error,
  busy,
  save,
}: {
  graph: Graph
  language: Language
  // Answers stay in the open tab until they are saved.
  memory: string
  close: () => void
  error: string
  busy: boolean
  save: (items: Graph) => void
}) {
  const [{ page, answers }, remember] = useState<{ page: Page; answers: Answers }>(() => {
    try {
      const kept = JSON.parse(sessionStorage.getItem(memory) ?? 'null')
      if (kept && pages.includes(kept.page))
        return { page: kept.page, answers: { ...emptyAnswers(), ...kept.answers } }
    } catch {
      /* start again */
    }
    return { page: 'name', answers: emptyAnswers() }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(memory, JSON.stringify({ page, answers }))
    } catch {
      /* the open form still holds the answers */
    }
  }, [memory, page, answers])
  const set = (fields: Partial<Answers>) =>
    remember((v) => ({ ...v, answers: { ...v.answers, ...fields } }))
  const steps = filledSteps(answers)
  const newcomers = people(answers).filter((name) => !actorNamed(graph, name))
  const goals = graph.filter((n) => n.kind === 'goal')
  const rules = graph.filter((n) => n.kind === 'rule')
  const actors = graph.filter((n) => n.kind === 'actor')
  const shown = pages.filter((p) => p !== 'people' || p === page || newcomers.length)
  const at = shown.indexOf(page)
  const go = (to: Page) => remember((v) => ({ ...v, page: to }))
  const step = (id: string, fields: Partial<Answers['steps'][number]>) =>
    set({ steps: answers.steps.map((s) => (s.id === id ? { ...s, ...fields } : s)) })
  const trouble = (id: string, fields: Partial<Answers['troubles'][number]>) =>
    set({ troubles: answers.troubles.map((t) => (t.id === id ? { ...t, ...fields } : t)) })
  const rule = (fields: Partial<Answers['rule']>) => set({ rule: { ...answers.rule, ...fields } })
  function swap(i: number, to: number) {
    const next = [...answers.steps]
    const [moved] = next.splice(i, 1)
    next.splice(to, 0, moved)
    set({ steps: next })
  }
  const stepOptions = steps.map((s, i) => (
    <option key={s.id} value={s.id}>
      {i + 1}. {s.title}
    </option>
  ))
  const content: Record<Page, () => ReactNode> = {
    name: () => (
      <>
        <p>
          {msg('Take one thing that people do from start to finish. Other processes can follow later.')}
        </p>
        <label>
          {msg('Process name')}
          <input
            autoFocus
            required
            maxLength={160}
            value={answers.name}
            placeholder={msg('For example, cancel an appointment')}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <label>
          {msg('Part of the business')}
          <input
            maxLength={80}
            list="guide-contexts"
            value={answers.context}
            placeholder={msg('For example, appointments')}
            onChange={(e) => set({ context: e.target.value })}
          />
        </label>
        <datalist id="guide-contexts">
          {[...new Set(graph.map((n) => n.context))].filter(Boolean).map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </>
    ),
    goal: () => (
      <>
        {goals.length > 0 && (
          <label>
            {msg('Goal')}
            <select
              autoFocus
              value={answers.existingGoal}
              onChange={(e) => set({ existingGoal: e.target.value })}
            >
              <option value="">{msg('A new goal')}</option>
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {!answers.existingGoal && (
          <label>
            {msg('Who gets which result?')}
            <textarea
              autoFocus={!goals.length}
              rows={3}
              maxLength={8000}
              value={answers.goal}
              placeholder={msg(
                'For example, the patient cancels without calling, and the time is free for others',
              )}
              onChange={(e) => set({ goal: e.target.value })}
            />
          </label>
        )}
      </>
    ),
    frame: () => (
      <>
        <label>
          {msg('It starts when…')}
          <input
            autoFocus
            maxLength={2000}
            value={answers.starts}
            placeholder={msg('the patient cannot come')}
            onChange={(e) => set({ starts: e.target.value })}
          />
        </label>
        <label>
          {msg('It is finished when…')}
          <input
            maxLength={2000}
            value={answers.ends}
            placeholder={msg('the time is free and the patient knows it')}
            onChange={(e) => set({ ends: e.target.value })}
          />
        </label>
      </>
    ),
    steps: () => (
      <>
        <p>{msg('One line for each action, in the usual order. What can go differently comes later.')}</p>
        {answers.steps.map((s, i) => (
          <fieldset className="fact stack" key={s.id}>
            <legend>
              {msg('Step')} {i + 1}
            </legend>
            <div className="grid2">
              <label>
                {msg('Who acts?')}
                <input
                  autoFocus={!i}
                  maxLength={160}
                  list="guide-actors"
                  value={s.who}
                  placeholder={msg('For example, patient')}
                  onChange={(e) => step(s.id, { who: e.target.value })}
                />
              </label>
              <label>
                {msg('What do they do?')}
                <input
                  required={!i}
                  maxLength={160}
                  value={s.title}
                  placeholder={msg('For example, cancel the appointment')}
                  onChange={(e) => step(s.id, { title: e.target.value })}
                />
              </label>
            </div>
            <label>
              {msg('What is the result?')}
              <input
                maxLength={8000}
                value={s.result}
                placeholder={msg('For example, the time is free again')}
                onChange={(e) => step(s.id, { result: e.target.value })}
              />
            </label>
            {answers.steps.length > 1 && (
              <div className="flow">
                <button
                  type="button"
                  className="icon"
                  aria-label={msg('Move up') + ' ' + (i + 1)}
                  disabled={!i}
                  onClick={() => swap(i, i - 1)}
                >
                  <ArrowUp />
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={msg('Move down') + ' ' + (i + 1)}
                  disabled={i === answers.steps.length - 1}
                  onClick={() => swap(i, i + 1)}
                >
                  <ArrowDown />
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={msg('Remove step') + ' ' + (i + 1)}
                  onClick={() => set({ steps: answers.steps.filter((x) => x.id !== s.id) })}
                >
                  <Trash2 />
                </button>
              </div>
            )}
          </fieldset>
        ))}
        <datalist id="guide-actors">
          {[...new Set([...actors.map((a) => a.title), ...people(answers)])].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {answers.steps.length < 40 && (
          <button
            type="button"
            className="btn"
            onClick={() => set({ steps: [...answers.steps, emptyStep()] })}
          >
            <Plus />
            {msg('Add step')}
          </button>
        )}
      </>
    ),
    people: () => (
      <>
        <p>
          {msg('These names are new here. Say in a few words who they are and what they may decide.')}
        </p>
        {newcomers.map((name, i) => (
          <label key={name}>
            {name}
            <input
              autoFocus={!i}
              maxLength={2000}
              value={answers.people[name] ?? ''}
              onChange={(e) => set({ people: { ...answers.people, [name]: e.target.value } })}
            />
          </label>
        ))}
      </>
    ),
    trouble: () => (
      <>
        <p>
          {msg('A refusal, a cancellation, a mistake, no answer in time. Describe each case separately.')}
        </p>
        {answers.troubles.map((t, i) => (
          <fieldset className="fact stack" key={t.id}>
            <legend>
              {msg('Case')} {i + 1}
            </legend>
            <label>
              {msg('At which step?')}
              <select
                value={placed(answers, t.step)}
                onChange={(e) => trouble(t.id, { step: e.target.value })}
              >
                {stepOptions}
              </select>
            </label>
            <label>
              {msg('What happened?')}
              <input
                autoFocus
                maxLength={160}
                value={t.situation}
                placeholder={msg('For example, the visit starts in ten minutes')}
                onChange={(e) => trouble(t.id, { situation: e.target.value })}
              />
            </label>
            <label>
              {msg('What must happen then?')}
              <textarea
                rows={2}
                maxLength={8000}
                value={t.outcome}
                placeholder={msg('For example, ask the patient to call. The appointment stays.')}
                onChange={(e) => trouble(t.id, { outcome: e.target.value })}
              />
            </label>
            <label>
              {msg('Then the process…')}
              <select value={t.to} onChange={(e) => trouble(t.id, { to: e.target.value })}>
                <option value="">{msg('stops here')}</option>
                {steps
                  .filter((s) => s.id !== placed(answers, t.step))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {msg('goes to')} «{s.title}»
                    </option>
                  ))}
              </select>
            </label>
            <button
              type="button"
              className="subtle"
              onClick={() => set({ troubles: answers.troubles.filter((x) => x.id !== t.id) })}
            >
              <Trash2 />
              {msg('Remove case')}
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          className="btn"
          onClick={() => set({ troubles: [...answers.troubles, emptyTrouble(steps[0].id)] })}
        >
          <Plus />
          {msg('Add case')}
        </button>
      </>
    ),
    rule: () => {
      const r = answers.rule
      return (
        <>
          <p>{msg('For example, how late a cancellation is free, or who may approve a discount.')}</p>
          {rules.length > 0 && (
            <label>
              {msg('Rule')}
              <select value={r.existing} onChange={(e) => rule({ existing: e.target.value })}>
                <option value="">{msg('A new rule')}</option>
                {rules.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!r.existing && (
            <>
              <label>
                {msg('What does it decide?')}
                <input
                  autoFocus
                  maxLength={160}
                  value={r.title}
                  placeholder={msg('For example, free cancellation')}
                  onChange={(e) => rule({ title: e.target.value })}
                />
              </label>
              <label>
                {msg('Say the rule in your own words')}
                <textarea
                  rows={3}
                  maxLength={8000}
                  value={r.text}
                  onChange={(e) => rule({ text: e.target.value })}
                />
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={r.numeric}
                  onChange={(e) => rule({ numeric: e.target.checked })}
                />
                {msg('It depends on a number')}
              </label>
              {r.numeric && (
                <div className="fact stack">
                  <div className="grid2">
                    <label>
                      {msg('Which number is the boundary?')}
                      <input
                        type="number"
                        step="any"
                        required
                        value={r.edge}
                        onChange={(e) => rule({ edge: e.target.value })}
                      />
                    </label>
                    <label>
                      {msg('Unit')}
                      <input
                        required
                        maxLength={160}
                        value={r.unit}
                        placeholder={msg('For example, hours')}
                        onChange={(e) => rule({ unit: e.target.value })}
                      />
                    </label>
                  </div>
                  <label>
                    {msg('What happens below it?')} {r.edge && '< ' + r.edge + ' ' + r.unit}
                    <input
                      required
                      maxLength={160}
                      value={r.below}
                      onChange={(e) => rule({ below: e.target.value })}
                    />
                  </label>
                  <label>
                    {msg('What happens exactly at it and above?')}{' '}
                    {r.edge && '≥ ' + r.edge + ' ' + r.unit}
                    <input
                      required
                      maxLength={160}
                      value={r.from}
                      onChange={(e) => rule({ from: e.target.value })}
                    />
                  </label>
                  <small>{msg('More ranges and several facts can be added to the rule later.')}</small>
                </div>
              )}
            </>
          )}
          {(r.existing || r.title.trim()) && (
            <label>
              {msg('At which step does it decide?')}
              <select value={placed(answers, r.step)} onChange={(e) => rule({ step: e.target.value })}>
                {stepOptions}
              </select>
            </label>
          )}
        </>
      )
    },
    example: () => (
      <>
        <p>{msg('Use real names, dates and amounts. The team will check the product against it.')}</p>
        <label>
          {msg('What was the situation?')}
          <input
            autoFocus
            maxLength={160}
            value={answers.example.title}
            placeholder={msg('For example, Anna cancels on Monday a visit on Friday')}
            onChange={(e) => set({ example: { ...answers.example, title: e.target.value } })}
          />
        </label>
        <label>
          {msg('How must it end?')}
          <textarea
            rows={3}
            maxLength={8000}
            value={answers.example.outcome}
            placeholder={msg('For example, Friday 10:00 is free, and Anna sees that nothing is owed')}
            onChange={(e) => set({ example: { ...answers.example, outcome: e.target.value } })}
          />
        </label>
      </>
    ),
    preview: () => {
      const made = describeProcess(answers, graph, language)
      const added = made.filter((n) => !graph.some((g) => g.id === n.id)).length
      return (
        <>
          <h3>{answers.name}</h3>
          <Diagram {...{ answers, graph }} />
          <ul className="guideList">
            {(
              [
                ['goal', graph.find((g) => g.id === answers.existingGoal)?.title ?? answers.goal],
                ['frame', [answers.starts, answers.ends].filter(Boolean).join(' → ')],
                [
                  'rule',
                  graph.find((g) => g.id === answers.rule.existing)?.title ??
                    [answers.rule.title, answers.rule.text].filter(Boolean).join('. '),
                ],
                ['example', [answers.example.title, answers.example.outcome].filter(Boolean).join(' → ')],
                [
                  'trouble',
                  answers.troubles
                    .map((t) => t.situation)
                    .filter(Boolean)
                    .join('; '),
                ],
              ] as [Page, string][]
            ).map(([key, value]) => (
              <li key={key}>
                <small>{msg(questions[key])}</small>
                <span>{value || msg('Not answered')}</span>
                <button type="button" className="subtle" onClick={() => go(key)}>
                  {msg('Change')}
                </button>
              </li>
            ))}
          </ul>
          <small>
            {msg('Saving adds everything to the draft at once. You can edit it all later.')} · +{added}
          </small>
        </>
      )
    },
  }
  return (
    <Dialog title={msg('Describe a process')} wide close={close}>
      <form
        className="guide"
        onSubmit={(e) => {
          e.preventDefault()
          if (page === 'preview') save(describeProcess(answers, graph, language))
          else go(shown[at + 1])
        }}
      >
        <div className="tourProgress">
          <span>
            {at + 1} / {shown.length}
          </span>
          <progress value={at + 1} max={shown.length} />
        </div>
        <h3>{msg(questions[page])}</h3>
        <div className="stack" key={page}>
          {content[page]()}
        </div>
        <Message error={error} />
        <footer>
          {at > 0 && (
            <button type="button" className="btn" disabled={busy} onClick={() => go(shown[at - 1])}>
              <ArrowLeft />
              {msg('Back')}
            </button>
          )}
          <button className="btn primary" disabled={busy}>
            {page === 'preview' ? msg('Save to branch') : msg('Next')}
            <ArrowRight />
          </button>
        </footer>
        {page !== 'name' && page !== 'steps' && page !== 'preview' && (
          <small>
            {msg(
              'Not sure yet? Leave it empty. What a release needs will appear in the list of what is missing.',
            )}
          </small>
        )}
      </form>
    </Dialog>
  )
}
