import { useState, useEffect } from 'react'
import { Plus, Trash2, Link2, X } from 'lucide-react'
import {
  type Graph,
  type Item,
  type Band,
  type Kind,
  type Relation,
  kinds,
  labels,
  relations,
  uid,
  nodeSchema,
  pairRules,
} from '../src/graph.ts'
import { Dialog, Message } from './ui.tsx'

const newBand = (): Band => ({ id: uid(), min: null, max: null, lower: true, upper: false, result: '' })
export function Editor({
  graph,
  initial,
  save,
  close,
  error,
  busy,
  from,
}: {
  graph: Graph
  initial?: Item
  save: (n: Item) => void
  close: () => void
  error: string
  busy: boolean
  from?: Item
}) {
  const [n, set] = useState<Item>(
    initial ?? {
      id: uid(),
      kind: graph.length ? 'rule' : 'goal',
      title: '',
      text: '',
      context: '',
      source: '',
      links: from ? [{ type: 'ref', to: from.id }] : [],
    },
  )
  const [validation, invalid] = useState('')
  const update = (delta: Partial<Item>) => set((v) => ({ ...v, ...delta }))
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  function rows(next: Band[]) {
    update({ table: next.length ? { unit: n.table?.unit ?? 'мин', rows: next } : undefined })
  }
  const rules = graph.filter((i) => i.table)
  return (
    <Dialog title={initial ? 'Изменить элемент' : 'Новый элемент'} wide close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const parsed = nodeSchema.safeParse(n)
          if (!parsed.success) return invalid('Заполните обязательные поля и результаты всех интервалов.')
          invalid('')
          save(parsed.data)
        }}
      >
        <div className="grid2">
          <label>
            Тип
            <select
              value={n.kind}
              disabled={!!initial}
              onChange={(e) =>
                update({
                  kind: e.target.value as Kind,
                  sample: undefined,
                  table: undefined,
                  assertions: undefined,
                })
              }
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Контекст
            <input
              placeholder="Например, продажи"
              value={n.context}
              onChange={(e) => update({ context: e.target.value })}
            />
          </label>
        </div>
        <label>
          Название
          <input
            required
            maxLength={160}
            placeholder="Назовите элемент"
            value={n.title}
            onChange={(e) => update({ title: e.target.value })}
          />
        </label>
        <label>
          Описание
          <textarea
            rows={4}
            placeholder="Что должно произойти и при каких условиях?"
            value={n.text}
            onChange={(e) => update({ text: e.target.value })}
          />
        </label>
        {n.kind === 'rule' && (
          <div className="stack callout">
            <div className="spread">
              <b>Таблица условий</b>
              <button
                type="button"
                className="subtle"
                onClick={() => rows([...(n.table?.rows ?? []), newBand()])}
              >
                <Plus /> Интервал
              </button>
            </div>
            {n.table && (
              <>
                <label>
                  Единица измерения
                  <input
                    required
                    value={n.table.unit}
                    onChange={(e) => update({ table: { ...n.table!, unit: e.target.value } })}
                  />
                </label>
                <small>
                  Оставьте крайнее поле пустым для интервала без границы. Покройте всю числовую прямую.
                </small>
                {n.table.rows.map((r, i) => {
                  const change = (d: Partial<Band>) =>
                    rows(n.table!.rows.map((b) => (b.id === r.id ? { ...b, ...d } : b)))
                  return (
                    <div className="flow bands" key={r.id}>
                      <select
                        aria-label={'Нижняя граница ' + (i + 1)}
                        value={+r.lower}
                        onChange={(e) => change({ lower: !!+e.target.value })}
                      >
                        <option value={1}>≥</option>
                        <option value={0}>&gt;</option>
                      </select>
                      <input
                        type="number"
                        step="any"
                        placeholder="−∞"
                        aria-label={'От ' + (i + 1)}
                        value={r.min ?? ''}
                        onChange={(e) =>
                          change({ min: e.target.value === '' ? null : e.target.valueAsNumber })
                        }
                      />
                      <select
                        aria-label={'Верхняя граница ' + (i + 1)}
                        value={+r.upper}
                        onChange={(e) => change({ upper: !!+e.target.value })}
                      >
                        <option value={1}>≤</option>
                        <option value={0}>&lt;</option>
                      </select>
                      <input
                        type="number"
                        step="any"
                        aria-label={'До ' + (i + 1)}
                        placeholder="+∞"
                        value={r.max ?? ''}
                        onChange={(e) =>
                          change({ max: e.target.value === '' ? null : e.target.valueAsNumber })
                        }
                      />
                      <input
                        required
                        placeholder="Результат"
                        value={r.result}
                        onChange={(e) => change({ result: e.target.value })}
                      />
                      <button
                        type="button"
                        aria-label="Убрать интервал"
                        className="icon"
                        onClick={() => rows(n.table!.rows.filter((b) => b.id !== r.id))}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  )
                })}
              </>
            )}
          </div>
        )}
        {n.kind === 'example' && (
          <details open={!!n.assertions}>
            <summary>Ожидания к таблице в описании правила</summary>
            <small>
              Укажите точную подпись первой ячейки строки, заголовок столбца и ожидаемое значение. Свяжите
              пример с правилом через «Проверяет».
            </small>
            {n.assertions?.map((a, i) => {
              const change = (field: keyof typeof a, value: string) =>
                update({
                  assertions: n.assertions!.map((v, j) => (j === i ? { ...v, [field]: value } : v)),
                })
              return (
                <div className="callout stack" key={i}>
                  <label>
                    Правило
                    <select required value={a.rule} onChange={(e) => change('rule', e.target.value)}>
                      <option value="">Выберите правило</option>
                      {graph
                        .filter((g) => ['rule', 'constraint'].includes(g.kind))
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.title}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div className="grid3">
                    {(['row', 'column', 'expected'] as const).map((key, k) => (
                      <label key={key}>
                        {['Строка', 'Столбец', 'Ожидается'][k]}
                        <input
                          required
                          maxLength={160}
                          value={a[key]}
                          onChange={(e) => change(key, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                  <button
                    className="subtle"
                    type="button"
                    onClick={() =>
                      update({
                        assertions:
                          n.assertions!.length === 1
                            ? undefined
                            : n.assertions!.filter((_, j) => j !== i),
                      })
                    }
                  >
                    Удалить ожидание
                  </button>
                </div>
              )
            })}
            <button
              type="button"
              className="subtle"
              onClick={() =>
                update({
                  assertions: [...(n.assertions ?? []), { rule: '', row: '', column: '', expected: '' }],
                })
              }
            >
              Добавить ожидание
            </button>
          </details>
        )}
        {n.kind === 'example' && rules.length > 0 && (
          <>
            <label>
              Числовой пример
              <select
                value={n.sample?.rule ?? ''}
                onChange={(e) => {
                  const rule = e.target.value,
                    links = n.links.filter((l) => l.to !== rule || l.type !== 'tests')
                  update(
                    rule
                      ? {
                          sample: { rule, input: 0, expected: '' },
                          links: [...links, { type: 'tests', to: rule }],
                        }
                      : { sample: undefined },
                  )
                }}
              >
                <option value="">Без числового условия</option>
                {rules.map((r) => (
                  <option value={r.id} key={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </label>
            {n.sample && (
              <div className="grid2">
                <label>
                  Входное значение
                  <input
                    type="number"
                    step="any"
                    required
                    value={n.sample.input}
                    onChange={(e) => update({ sample: { ...n.sample!, input: e.target.valueAsNumber } })}
                  />
                </label>
                <label>
                  Ожидаемый результат
                  <input
                    required
                    value={n.sample.expected}
                    onChange={(e) => update({ sample: { ...n.sample!, expected: e.target.value } })}
                  />
                </label>
              </div>
            )}
          </>
        )}
        <div className="stack">
          <div className="spread">
            <b>Исходящие связи</b>
            <button
              type="button"
              className="subtle"
              disabled={!graph.some((g) => g.id !== n.id)}
              onClick={() => update({ links: [...n.links, { type: 'ref', to: '' }] })}
            >
              <Link2 /> Связать
            </button>
          </div>
          {n.links.map((l, i) => {
            const change = (type: Relation, to: string) =>
              update({ links: n.links.map((v, j) => (i === j ? { type, to } : v)) })
            const allowed = pairRules[l.type]?.[1]
            const targets = graph.filter((t) => n.id !== t.id && (!allowed || allowed.includes(t.kind)))
            return (
              <div className="flow" key={i}>
                <select
                  aria-label="Связь"
                  value={l.type}
                  onChange={(e) => change(e.target.value as Relation, '')}
                >
                  {(Object.keys(relations) as Relation[])
                    .filter((t) => !pairRules[t] || pairRules[t]![0].includes(n.kind))
                    .map((t) => (
                      <option key={t} value={t}>
                        {relations[t]}
                      </option>
                    ))}
                </select>
                <select
                  aria-label="Цель связи"
                  required
                  value={l.to}
                  onChange={(e) => change(l.type, e.target.value)}
                >
                  <option value="">Выберите элемент</option>
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} · {labels[t.kind]}
                    </option>
                  ))}
                </select>
                <button
                  className="icon"
                  type="button"
                  aria-label="Убрать связь"
                  onClick={() => update({ links: n.links.filter((_, j) => j !== i) })}
                >
                  <X />
                </button>
              </div>
            )
          })}
        </div>
        {n.notes?.map((note, i) => (
          <details key={i}>
            <summary>Пояснение · {note.title}</summary>
            <div className="stack noteEditor">
              <label>
                Заголовок пояснения
                <input
                  required
                  maxLength={160}
                  value={note.title}
                  onChange={(e) =>
                    update({
                      notes: n.notes?.map((r, k) => (k === i ? { ...r, title: e.target.value } : r)),
                    })
                  }
                />
              </label>
              <label>
                Текст пояснения
                <textarea
                  rows={10}
                  maxLength={40000}
                  required
                  value={note.text}
                  onChange={(e) =>
                    update({
                      notes: n.notes?.map((r, k) => (k === i ? { ...r, text: e.target.value } : r)),
                    })
                  }
                />
              </label>
              <label>
                Источник пояснения
                <input
                  maxLength={800}
                  value={note.source}
                  onChange={(e) =>
                    update({
                      notes: n.notes?.map((r, k) => (k === i ? { ...r, source: e.target.value } : r)),
                    })
                  }
                />
              </label>
              <button
                className="subtle"
                type="button"
                onClick={() => update({ notes: n.notes?.filter((_, k) => k !== i) })}
              >
                Убрать пояснение
              </button>
            </div>
          </details>
        ))}
        <button
          className="subtle"
          type="button"
          onClick={() => update({ notes: [...(n.notes ?? []), { title: '', text: '', source: '' }] })}
        >
          <Plus />
          Добавить пояснение
        </button>
        <label>
          Источник
          <input
            placeholder="Документ, ссылка или основание решения"
            value={n.source}
            onChange={(e) => update({ source: e.target.value })}
          />
        </label>
        <Message error={validation || error} />
        <footer>
          <button type="button" className="btn" onClick={close}>
            Отмена
          </button>
          <button className="btn primary" disabled={busy}>
            Сохранить в ветке
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
