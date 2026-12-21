// Convert the addressable BAAG tables at build time. Relationships are declared
// by the column schema and explicit links, never inferred from natural language.
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { marked } from 'marked'
import { graphSchema, validate, type Graph, type Item, type Kind, type Relation } from '../src/graph.ts'

const catalog = 'model/catalog',
  processes = 'model/processes',
  root = 'model/README',
  interfaces = 'model/interfaces',
  decisions = 'model/decisions',
  coverage = 'model/coverage',
  acceptance = 'quality/acceptance'
const docs = new Map<string, string>()
function doc(file: string) {
  if (!docs.has(file)) docs.set(file, readFileSync('docs/' + file + '.md', 'utf8'))
  return docs.get(file)!
}
function tables(file: string, header: string, columns: number) {
  const rows = marked
    .lexer(doc(file))
    .flatMap((t) =>
      t.type === 'table' && t.header[0].text === header && t.header.length === columns ? t.rows : [],
    )
  if (!rows.length) throw Error('Missing table: ' + file + ' / ' + header)
  return rows.map((row) => row.map((c: { text: string }) => c.text))
}
function anchor(s: string) {
  const value = s.match(/<a name="([a-z]+[0-9]+)"><\/a>/)?.[1]
  if (!value) throw Error('Missing address: ' + s)
  return value.toUpperCase()
}
function refs(s: string) {
  return Array.from(s.matchAll(/\[[^\]]+\]\((?:[a-zA-Z]+\.md)?#([a-z]+\d+)\)/g), (m) =>
    m[1].toUpperCase(),
  )
}
function one(s: string) {
  const ids = refs(s)
  if (ids.length !== 1) throw Error('Expected a single address: ' + s)
  return ids[0]
}
function plain(s: string) {
  return s
    .replaceAll(/<a name="[a-z0-9]+"><\/a>/g, '')
    .replaceAll(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replaceAll('**', '')
    .replaceAll('`', '')
    .trim()
}
function caption(cell: string) {
  return plain(cell).slice(anchor(cell).length).trim()
}
function source(file: string, id: string) {
  return 'docs/' + file + '.md#' + id.toLowerCase()
}
function parts(...pairs: [string, string][]) {
  return pairs.map(([heading, body]) => '**' + heading + '**\n\n' + body).join('\n\n')
}
function sections(file: string) {
  const chunks = doc(file).split(/^## /m).slice(1)
  return chunks.map((s) => ({
    title: s.slice(0, s.indexOf('\n')).trim(),
    text: s.slice(s.indexOf('\n')).trim(),
  }))
}
const goals = [
  'Кого допускать в проект',
  'Одно значение в разных представлениях',
  'Совместная подготовка изменений',
  'Понятное решение о качестве',
  'Утверждение и восстановление версии',
  'Проверенный план реализации',
  'Исполнители и доступность ресурсов',
  'Подтверждённое состояние среды',
  'Независимость установки',
  'Управление расходами',
]
export function compileBaag(): Graph {
  docs.clear()
  const items = new Map<string, Item>()
  const contexts = new Map<string, string>()
  const edges: { from: string; type: Relation; to: string }[] = []
  const index = new Map<string, string>()
  function link(from: string, type: Relation, ...targets: string[]) {
    for (const to of targets) edges.push({ from, type, to })
  }
  function find(id: string) {
    const item = items.get(id)
    if (!item) throw Error('Missing BAAG card ' + id)
    return item
  }
  function add(
    id: string,
    kind: Kind,
    title: string,
    text: string,
    ctx: string,
    file: string,
    origin = source(file, id),
  ) {
    if (items.has(id)) throw Error('Duplicate BAAG address ' + id)
    items.set(id, {
      id,
      kind,
      title,
      text,
      source: origin,
      context: ctx ? find(ctx).title : 'Весь проект',
      links: [],
    })
    contexts.set(id, ctx)
    index.set(source(file, id), id)
    index.set(origin, id)
  }
  const responsibilities = new Map(
    tables('architecture', 'Домен', 3).map(([name, scope]) => [name, scope]),
  )
  for (const [area, context, goal, flow] of tables(root, 'Область', 4)) {
    const b = area.includes('<a ') ? anchor(area) : one(area),
      k = anchor(context),
      z = anchor(goal)
    if (!items.has(b)) {
      const scope = responsibilities.get(caption(area))
      if (!scope) throw Error('Missing scope for ' + b)
      add(b, 'domain', caption(area), scope + '?', '', root)
    }
    add(
      k,
      'context',
      caption(context),
      'Контекст области «' +
        find(b).title +
        '». Цель — [' +
        goals[Number(z.slice(1)) - 1] +
        '](#item=' +
        z +
        ').',
      '',
      root,
    )
    find(k).context = find(k).title
    add(z, 'goal', goals[Number(z.slice(1)) - 1], caption(goal), k, root)
    link(b, 'contains', k)
    link(k, 'contains', z)
    for (const w of refs(flow)) {
      contexts.set(w, k)
      link(z, 'uses', w)
    }
  }
  for (const [flow, trigger, views] of tables(root, 'Процесс', 3)) {
    const w = one(flow),
      k = contexts.get(w)!
    const section = sections(processes).find((s) => s.title.startsWith(w + ' — '))
    if (!section || !k) throw Error('Missing process ' + w)
    const screens = refs(views)
    const intro = section.text.split('\n').find((s) => s.startsWith('Экраны ')) ?? ''
    const stepIds = refs(intro)
    add(
      w,
      'process',
      section.title.slice(w.length + 3),
      parts(
        ['Начало', trigger],
        ['Цель', '[' + find('Z' + k.slice(1)).title + '](#item=Z' + k.slice(1) + ')'],
      ),
      k,
      processes,
    )
    link(w, 'ref', ...screens, ...stepIds.filter((r) => r.startsWith('X') || r.startsWith('AC')))
  }
  const readers = new Map<string, string[]>()
  const stepsByActor = new Map<string, string[]>()
  for (const [cell, ctx, value, topic] of tables(catalog, 'Термин', 4)) {
    const t = anchor(cell)
    add(t, 'term', caption(cell), value, one(ctx), catalog)
    link(t, 'uses', ...refs(topic))
  }
  for (const [cell, scope, acts] of tables(catalog, 'Участник', 3)) {
    const h = anchor(cell)
    add(h, 'actor', caption(cell), scope, '', catalog)
    stepsByActor.set(h, refs(acts))
  }
  for (const [cell, ctx, fields, states, retention] of tables(catalog, 'Объект', 5)) {
    add(
      anchor(cell),
      'object',
      caption(cell),
      parts(['Значимые поля', fields], ['Состояния и ограничения', states], ['Хранение', retention]),
      one(ctx),
      catalog,
    )
  }
  let active = ''
  for (const t of marked.lexer(doc(processes))) {
    if (t.type === 'heading' && t.depth === 2) active = t.text.split(' ')[0]
    if (t.type !== 'table' || t.header[0].text !== 'Шаг') continue
    const process = find(active)
    for (const cells of t.rows) {
      const [cell, actors, read, write, apply, outcome] = cells.map((c: { text: string }) => c.text)
      const id = anchor(cell)
      add(
        id,
        'step',
        caption(cell),
        parts(
          ['Процесс', '[' + process.title + '](#item=' + active + ')'],
          ['Исходы и продолжение', outcome],
        ),
        contexts.get(active)!,
        processes,
      )
      link(active, 'contains', id)
      for (const actor of refs(actors)) link(actor, 'acts', id)
      link(id, 'reads', ...refs(read))
      link(id, 'changes', ...refs(write))
      link(id, 'applies', ...refs(apply))
      link(
        id,
        'next',
        ...refs(outcome).filter((v) => v !== id && (v.startsWith('S') || v.startsWith('W'))),
      )
      link(id, 'ref', ...refs(outcome).filter((v) => !v.startsWith('S') && !v.startsWith('W')))
    }
  }
  for (const [cell, actors, data, inputs, steps, result] of tables(interfaces, 'Экран', 6)) {
    const id = anchor(cell)
    const actions = refs(steps)
    add(
      id,
      'screen',
      caption(cell),
      parts(['Действия', inputs], ['Результат и переходы', result]),
      id === 'E5' ? 'K3' : contexts.get(actions[0])!,
      interfaces,
    )
    link(id, 'visibleTo', ...refs(actors))
    link(id, 'shows', ...refs(data), ...actions)
    link(id, 'opens', ...refs(result).filter((r) => r !== id && r.startsWith('E')))
  }
  for (const [cell, ctx, boundary, steps, objects, effect, failure] of tables(interfaces, 'Обмен', 7)) {
    const id = anchor(cell)
    const [send, receive] = boundary.split('→')
    add(
      id,
      'exchange',
      caption(cell),
      parts(['Вход и результат', effect], ['Отказ и повтор', failure]),
      one(ctx),
      interfaces,
    )
    link(id, 'sender', ...refs(send))
    link(id, 'recipient', ...refs(receive))
    link(id, 'involves', ...refs(steps))
    link(id, 'uses', ...refs(objects))
  }
  for (const [cell, ctx, choice, revisit, targets] of tables(decisions, 'Вопрос', 5)) {
    const id = anchor(cell)
    add(
      id,
      'decision',
      caption(cell),
      parts(['Выбор и основание', choice], ['Когда пересмотреть', revisit]),
      one(ctx),
      decisions,
    )
    link(id, 'explains', ...refs(targets))
  }
  const scenarioMatrix = new Map(
    tables(acceptance, 'Сценарий', 4).map(([, rules, action, expected]) => [
      anchor(action),
      { rules, action: plain(action), expected },
    ]),
  )
  for (const [cell, type, ctx, steps, examples] of tables(coverage, 'Группа и источник', 5)) {
    const id = anchor(cell)
    const href = cell.match(/\]\(([^)]+)\)/)![1]
    const path = posix.normalize('docs/model/' + href)
    const file = path.split('#')[0].slice(5, -3)
    const sec = sections(file).find((v) => v.title.startsWith(id + '. '))
    if (!sec || !['Правило', 'Ограничение'].includes(type))
      throw Error('Source section ' + id + ' not found in ' + file)
    add(id, type === 'Правило' ? 'rule' : 'constraint', caption(cell), sec.text, one(ctx), coverage, path)
    readers.set(id, refs(steps))
    for (const ac of refs(examples)) link(ac, 'tests', id)
  }
  for (const row of [
    ...tables(coverage, 'Сценарий и ожидаемый результат', 4),
    ...tables(coverage, 'Новый пример', 6),
  ]) {
    const id = anchor(row[0]),
      original = scenarioMatrix.get(id)
    const [observer, steps, rules] = row.slice(-3)
    if (!original && row.length !== 6) throw Error('Missing scenario ' + id)
    const text = parts(
      ['Действие', original?.action ?? row[1]],
      ['Ожидаемый результат', original?.expected ?? row[2]],
    )
    add(
      id,
      'example',
      caption(row[0]),
      text,
      contexts.get(refs(rules)[0])!,
      coverage,
      source(original ? acceptance : coverage, id),
    )
    link(id, 'tests', ...refs(steps), ...refs(rules))
    for (const h of refs(observer)) link(h, 'observes', id)
  }
  if (items.size !== 329) throw Error('Unexpected number of core BAAG records: ' + items.size)
  for (const [id, steps] of [...readers, ...stepsByActor]) {
    for (const step of steps) {
      const actor = stepsByActor.has(id)
      if (
        !edges.some((e) =>
          actor
            ? e.from === id && e.type === 'acts' && e.to === step
            : e.from === step && e.type === 'applies' && e.to === id,
        )
      )
        throw Error('Reverse index differs from step ' + step + ' for ' + id)
    }
  }

  // The model policy was added after the original 329 addresses. Keep its examples
  // separate from the 56 baseline acceptance scenarios.
  const policy = 'specification/models'
  const ml: [string, string[], string, string, string][] = [
    [
      'K4',
      ['S12', 'S17'],
      'Выбор проверки',
      'В условии есть слово «до», но точная граница не указана.',
      'Система предлагает уточнить границу. Из слов не возникает формального запрета.',
    ],
    [
      'K4',
      ['S11', 'S12', 'S17'],
      'Ответ с низкой уверенностью',
      'Сравнение двух описаний дало близкие оценки альтернатив.',
      'Показаны оба текста и предложение проверить вручную. Решения о выпуске нет.',
    ],
    [
      'K4',
      ['S17', 'S18'],
      'Возврат ровно за два часа',
      'Время до занятия равно 120 минутам. Минимум в таблице изменён со 120 на 121.',
      'Показан нарушенный пример для 120 минут независимо от ответа классификатора.',
    ],
    [
      'K6',
      ['S27', 'S28'],
      'Пределы автоматизации',
      'Модель считает план достаточным, но отсутствует допуск на поставку.',
      'Поставка остаётся заблокированной. Система объясняет, какого полномочия не хватает.',
    ],
    [
      'K3',
      ['S11', 'S12'],
      'Генерация без записи',
      'Черновик переписал условие возврата. Автор закрыл предложение.',
      'Текст, таблица, версия ветки и открытые вопросы остались прежними.',
    ],
  ]
  const rules = sections(policy)
  if (rules.length !== ml.length) throw Error('Review the model policy cases')
  ml.forEach(([k, steps, title, when, then], i) => {
    const id = 'M' + (i + 1),
      example = 'ME' + (i + 1)
    const address = 'docs/' + policy + '.md#' + slug(rules[i].title)
    add(id, 'rule', rules[i].title, rules[i].text, k, policy, address)
    add(
      example,
      'example',
      title,
      parts(['Действие', when], ['Ожидаемый результат', then]),
      k,
      policy,
      address,
    )
    index.set(address, id)
    for (const s of steps) link(s, 'applies', id)
    link(example, 'tests', id, ...steps)
    link(i === 3 ? 'H8' : 'H1', 'observes', example)
    link(id, 'ref', i === 3 ? 'P3' : 'X5', 'U3')
  })
  const setup = 'platform/setup'
  for (const [example, k, targets, action, expected] of tables(setup, 'Путь установки', 5)) {
    const id = anchor(example)
    add(
      id,
      'example',
      caption(example),
      parts(['Действие', action], ['Ожидаемый результат', expected]),
      k,
      setup,
    )
    link(id, 'tests', ...targets.split(' '))
    link('H1', 'observes', id)
  }
  link('W21', 'ref', 'W1', 'W6', 'W15', 'E7', 'ON1')
  link('E7', 'ref', 'ON2', 'ON3', 'ON4', 'W21')
  link('E16', 'ref', 'ON5')
  link('E20', 'ref', 'ON6')
  for (const [id, ctx] of contexts)
    if (ctx && !['goal', 'step', 'process'].includes(find(id).kind)) link(ctx, 'contains', id)
  for (const { from, type, to } of edges) {
    const node = find(from)
    find(to)
    if (!node.links.some((e) => e.to === to && e.type === type)) node.links.push({ type, to })
  }

  // Preserve deeper specifications in the same versioned snapshot as their subject.
  // A note is explanatory material. It does not create a second rule.
  function slug(title: string) {
    return title
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N} _-]/gu, '')
      .replaceAll(' ', '-')
  }
  function note(id: string, file: string, title: string, text: string, fragment?: string) {
    const card = find(id)
    const path = 'docs/' + file + '.md'
    const addr = fragment ? path + '#' + fragment : path
    if (!index.has(addr)) index.set(addr, id)
    if (!index.has(path)) index.set(path, id)
    ;(card.notes ??= []).push({ title, text: text.trim(), source: addr })
  }
  function chapter(id: string, file: string) {
    const s = doc(file)
    note(id, file, s.split('\n')[0].slice(2), s.slice(s.indexOf('\n')).trim())
  }
  function spread(file: string, ids: string[]) {
    const parts = sections(file)
    if (ids.length !== parts.length) throw Error('Review new sections of ' + file)
    parts.forEach(({ title, text }, i) => note(ids[i], file, title, text, slug(title)))
  }
  spread(setup, ['W21', 'E7', 'W6', 'M1', 'W15', 'E20', 'E19'])
  spread('delivery/dispatch', ['P2', 'P3', 'F3', 'F4', 'F5', 'P4'])
  spread('delivery/transitions', ['D3', 'D2', 'D5', 'D4'])
  spread('platform/continuity', ['A1', 'I3', 'I2', 'I4'])
  spread('specification/collaboration', ['W5', 'S8', 'S10', 'RL2', 'X4'])
  spread('specification/semantics', ['G1', 'G3', 'G2', 'G4', 'S8'])
  spread('specification/validation', ['V1', 'V1', 'V2', 'V3'])
  spread('specification/preview', ['W8', 'W9', 'E11', 'W18', 'E2'])
  spread('specification/workspace', ['U1', 'W3', 'W4', 'U4', 'E11'])
  spread('model/rehearsals', ['AC15', 'W7', 'AC50', 'AC16', 'G4'])
  for (const [id, file] of Object.entries({
    AC11: 'specification/checks',
    W8: 'model/candidate',
    W10: 'model/release',
    G2: 'model/metamodel',
    V3: 'model/overview',
    E6: 'quality/authoring',
    E10: 'specification/studio-check',
    E11: 'specification/example',
    E12: 'specification/baag',
    E14: 'delivery/walkthrough',
    I1: 'local',
    E7: 'mcp',
    K2: 'architecture',
    G4: 'quality/scope',
    J1: 'decisions',
  }))
    chapter(id, file)
  for (const [id, file] of Object.entries({ J1: 'research', J4: 'quality/review', J5: 'readiness' })) {
    const original = doc(file)
    note(
      id,
      file,
      'История проекта · ' + original.split('\n')[0].slice(2),
      '**Материал до начала разработки.** Актуальный объём работающей версии описан в [локальной инструкции](#item=I1).\n\n' +
        original.slice(original.indexOf('\n')).trim(),
    )
  }
  const files = new Set(Array.from(items.values(), (n) => n.source.split('#')[0].slice(5, -3)))
  for (const file of files) {
    const primary = Array.from(items.values()).filter(
      (n) =>
        n.source.startsWith('docs/' + file + '.md#') &&
        ['rule', 'constraint'].includes(n.kind) &&
        !n.id.startsWith('M'),
    )
    if (!primary.length) continue
    let last = primary[0]
    for (const section of sections(file)) {
      const rule = primary.find((n) => section.title.startsWith(n.id + '. '))
      if (rule) last = rule
      else note(last.id, file, section.title, section.text, slug(section.title))
    }
  }
  note(
    'K3',
    processes,
    'Общие условия шагов',
    doc(processes).split('<a name="w1">')[0].split('\n').slice(4, 11).join('\n'),
  )
  note(
    'E6',
    interfaces,
    'Пять представлений одного элемента',
    doc(interfaces)
      .split('### Пять способов редактирования одного элемента')[1]
      .split('## Где заканчиваются')[0],
  )
  note(
    'E3',
    interfaces,
    'Общие состояния экранов',
    doc(interfaces).split('### От входа')[0].split('\n').slice(8).join('\n'),
  )
  note(
    'O1',
    catalog,
    'Сроки хранения',
    doc(catalog).split('| Метка |').length === 2
      ? '| Метка |' + doc(catalog).split('| Метка |')[1].split('## Где данные используются')[0]
      : '',
  )
  // Local links must resolve within the same export, even without access to GitHub.
  function resolve(body: string, origin: string) {
    return body
      .replaceAll(/\[([^\]\n]+)\]\(([^\s)]+)\)/g, (all, label: string, url: string) => {
        if (url.startsWith('#item=')) return all
        if (url.startsWith('https://') || url.startsWith('http://')) return all
        const file = origin.split('#')[0]
        const path = url.startsWith('#')
          ? file + url
          : posix.normalize(posix.join(posix.dirname(file), url))
        const target = index.get(path) ?? index.get(path.split('#')[0])
        return target ? '[' + label + '](#item=' + target + ')' : label
      })
      .replaceAll(/<a (?:name|id)="[^"]+"><\/a>/g, '')
      .trim()
  }
  for (const item of items.values()) {
    const file = ['example', 'rule', 'constraint'].includes(item.kind)
      ? item.source
      : sourceFor(item.kind)
    item.text = resolve(item.text, file)
    for (const n of item.notes ?? []) n.text = resolve(n.text, n.source)
  }
  function sourceFor(kind: Kind) {
    if (kind === 'decision') return 'docs/model/decisions.md'
    if (kind === 'step' || kind === 'process') return 'docs/model/processes.md'
    if (kind === 'screen' || kind === 'exchange') return 'docs/model/interfaces.md'
    return 'docs/model/catalog.md'
  }
  for (const [example, rule, row, column, expected] of tables('specification/checks', 'Пример', 5)) {
    const item = find(example)
    ;(item.assertions ??= []).push({ rule, row, column, expected })
  }
  const graph = graphSchema.parse([...items.values()])
  const issues = validate(graph)
  if (issues.length) throw Error(JSON.stringify(issues.slice(0, 12)))
  return graph
}
