// How the container works, in one description. The scheme that Baag draws is made from it, and
// the command follows it with every step: `Walk` knows a step only if the description has it.
// So the scheme cannot tell something else than what happens. The tests go through every link.

// What stops the work, in one place for the code and for the words about it.
export const attempts = 3
export const plans = 6
// How often programs may start for one edition: a number, and more for each task.
export const most = { all: 30, each: 10 }
// And how often in a row without an answer.
export const fruitless = 10
export const tries = 5
export const rounds = 3

type Text = readonly [en: string, ru: string]
type Kind = 'agent' | 'program' | 'person' | 'condition' | 'end'
// Where it goes on: one goal, several, or an answer to the question. `<` marks a way back.
type Next = string | readonly string[] | { yes: string; no: string }
export type Step = {
  id: string
  kind: Kind
  title: Text
  who?: Text
  text?: Text
  // The part that shows it in detail.
  uses?: string
  next?: Next
}
type Part = { id: string; title: Text; steps: Step[] }

const lead: Text = ['Team lead', 'Тимлид']
const techlead: Text = ['Tech lead', 'Техлид']
const developer: Text = ['Developer', 'Разработчик']
const tester: Text = ['Tester', 'Проверяющий']
const owner: Text = ['Owner', 'Владелец']
const container: Text = ['container', 'контейнер']
const studio: Text = ['BAAG', 'BAAG']
const agent = (id: string, who: Text, title: Text, next: Next, text?: Text): Step => ({
  ...{ id, kind: 'agent', who, title, text, next },
  uses: who === lead ? 'turn' : 'run',
})
const program = (id: string, title: Text, next: Next, text?: Text, who = container): Step => ({
  ...{ id, kind: 'program', who, title, text, next },
})
const person = (id: string, who: Text, title: Text, next: Next, text?: Text): Step => ({
  ...{ id, kind: 'person', who, title, text, next },
})
const asks = (id: string, title: Text, yes: string, no: string, text?: Text): Step => ({
  ...{ id, kind: 'condition', title, text, next: { yes, no } },
})
const end = (id: string, title: Text, text?: Text): Step => ({ id, kind: 'end', title, text })

const late: Text = [
  'Nothing new is built after that, because the product can name the release at any moment. What came later belongs to the next release, or the team lead blocks this one.',
  'После этого для релиза ничего не строят: продукт может назвать его в любой момент. Что пришло позже, уходит в следующий релиз, или тимлид блокирует этот.',
]
export const parts: Part[] = [
  {
    id: 'start',
    title: ['Start of the release', 'Старт релиза'],
    steps: [
      person('approve', owner, ['approves the description', 'утверждает описание'], 'free', [
        'Confirms the release in person. Everything begins with this. As long as nothing was reported about it, more can be approved as its next edition.',
        'Лично подтверждает релиз. С этого всё начинается. Пока о релизе ничего не сообщили, можно утвердить дополнение как его следующую редакцию.',
      ]),
      asks('free', ['May this release begin?', 'Можно начать этот релиз?'], 'dev', '<approve', [
        'Not while a release is in development about which something was already reported, while the product has no version address or gives no fresh answer there, or if it already names this edition of the release or something later. The first release of a new product needs no answer.',
        'Нельзя, пока в разработке релиз, о котором уже что-то сообщили, у продукта нет адреса версии или свежего ответа с него, или продукт уже называет эту редакцию релиза либо что-то более позднее. Для первого релиза нового продукта ответ не нужен.',
      ]),
      program(
        'dev',
        ['Gives the release to development', 'Отдаёт релиз в разработку'],
        'gone',
        [
          'The executor sees the release, its edition and the mark of this sending.',
          'Исполнитель видит релиз, его редакцию и метку этой отправки.',
        ],
        studio,
      ),
      asks(
        'gone',
        ['Is {branch} missing or undone since?', '{branch} с тех пор пропала или откачена?'],
        'owner',
        'had',
        [
          'If the branch does not exist on the server, or was undone after this sending, the owner hears of it first.',
          'Если ветки нет на сервере или её откатили уже после этой отправки, сначала об этом узнаёт владелец.',
        ],
      ),
      asks('had', ['Was this release begun before?', 'Этот релиз уже начинали?'], 'undone', 'fresh', [
        'The container remembers the work on it, and a new approval goes on with that.',
        'Контейнер помнит работу над ним, и новое утверждение её продолжает.',
      ]),
      asks(
        'undone',
        ['Was {branch} undone before that?', '{branch} откатили до этого?'],
        'reopen',
        'leadplan',
        [
          'The container looks whether the branch is where it left it. If not, the owner has sent the release knowing that, and it is built again.',
          'Контейнер смотрит, там ли ветка, где он её оставил. Если нет, владелец отправил релиз, уже зная об этом, и его строят заново.',
        ],
      ),
      program('fresh', ['Begins from {branch}', 'Начинает с ветки {branch}'], 'leadplan', [
        'Earlier work, if there is any, stays in the clone under a name of its own.',
        'Прежняя работа, если была, остаётся в копии под своим именем.',
      ]),
      program(
        'reopen',
        ['Opens the finished tasks again', 'Снова открывает готовые задачи'],
        'leadplan',
        [
          'Their work can be missing in the product. Work that is not finished begins from the branch as it is now.',
          'Их результата в продукте больше может не быть. Незаконченная работа начинается от свежей ветки.',
        ],
      ),
      person('owner', owner, ['decides what comes next', 'решает, что дальше'], 'fixit', [
        'Reads in BAAG why the release is blocked. The owner can also stop a release in development, and that blocks it too.',
        'Читает в BAAG причину блокировки. Владелец может и сам остановить релиз в разработке, это тоже его блокирует.',
      ]),
      asks('fixit', ['Correct the description?', 'Исправить описание?'], '<approve', 'again', [
        'Yes: the owner approves the next edition, such as R2.2. No: the owner sends the same one again, with a note if needed.',
        'Да: владелец утверждает следующую редакцию, например R2.2. Нет: отправляет ту же ещё раз, можно с пояснением.',
      ]),
      asks('again', ['May it be sent again?', 'Можно отправить снова?'], '<dev', '<owner', [
        'It needs a fresh answer of the product that names nothing later than this edition. It can name this edition with one of its marks only if the owner has stopped it. The first release of a new product needs only the address, as long as nothing has ever answered there.',
        'Нужен свежий ответ продукта, где нет ничего позже этой редакции. Её саму с одной из её меток он может называть, только если релиз остановил владелец. Первому релизу нового продукта хватает адреса, пока там ещё ни разу не ответили.',
      ]),
    ],
  },
  {
    id: 'plan',
    title: ['Plan', 'План'],
    steps: [
      agent('leadplan', lead, ['starts the planning', 'запускает план'], 'lateplan', [
        'Can pass a note to the tech lead.',
        'Может передать техлиду пояснение.',
      ]),
      asks('lateplan', ['Is it already published?', 'Релиз уже опубликован?'], 'held', 'where', late),
      asks(
        'where',
        ['Is {branch} where it was left?', '{branch} там, где её оставили?'],
        'fits',
        'owner',
        [
          'The container has remembered the last commit of the branch. If it is gone, or the branch names another release, only the owner decides.',
          'Контейнер помнит последний коммит ветки. Если его там нет или ветка называет другой релиз, решает только владелец.',
        ],
      ),
      asks(
        'fits',
        ['Are the files of the release and Git ready?', 'Файлы релиза и Git готовы?'],
        'six',
        'stop',
        [
          'Until a task is done the container takes the branch as it is now. The version file and the copy of the description have to get into the product, and Git has to take commits.',
          'До первой готовой задачи контейнер берёт свежую ветку. Файл версии и копия описания должны попадать в продукт, а Git должен принимать коммиты.',
        ],
      ),
      asks('six', ['Is a limit of the edition used up?', 'Лимит редакции исчерпан?'], 'owner', 'ask', [
        `${plans} plans, or ${most.all} starts of programs and ${most.each} more for each task. They count for one edition, however often it is sent.`,
        `Это ${plans} планов или ${most.all} запусков программ и ещё по ${most.each} на каждую задачу. Счёт один на редакцию, сколько бы раз её ни отправляли.`,
      ]),
      asks(
        'ask',
        ['Did it fail again after another plan?', 'Не вышло и после нового плана?'],
        'question',
        'planning',
        [
          `Yes: ${attempts} attempts of the same work failed again, or the whole release was sent back ${attempts} times. Then only the owner can go on. After a new plan the refusals of an earlier task may go along with each of its items, so this can come earlier.`,
          `Да: та же работа снова не прошла ${attempts} раза или весь релиз вернули ${attempts} раза. Дальше решает только владелец. После нового плана возвраты прежней задачи могут перейти с каждым её пунктом, поэтому вопрос может прийти раньше.`,
        ],
      ),
      agent('question', techlead, ['asks the owner one question', 'готовит вопрос владельцу'], 'can', [
        'Says in plain words what keeps failing, and names two or three ways to go on. Another plan is refused here.',
        'Простыми словами пишет, что не получается, и предлагает два или три выхода. Новый план здесь не принимается.',
      ]),
      agent(
        'planning',
        techlead,
        ['reads the code and splits the release', 'изучает код и делит релиз'],
        'can',
        [
          'Splits the release into tasks or changes the earlier ones. Sees the earlier findings that are still known, the reasons of blocks and the note of the team lead.',
          'Делит релиз на задачи или меняет прежние. Видит прежние замечания, которые ещё известны, причины блокировок и пояснение тимлида.',
        ],
      ),
      asks('can', ['Can the release be built?', 'Релиз можно построить?'], 'alone', 'agree', [
        'The tech lead can answer that the description cannot be met.',
        'Техлид может ответить, что описание невыполнимо.',
      ]),
      agent(
        'agree',
        lead,
        ['compares the reason with the description', 'сверяет причину с описанием'],
        'right',
        ['Looks whether the tech lead has missed something.', 'Смотрит, не упустил ли техлид что-то.'],
      ),
      asks('right', ['Does the team lead agree?', 'Тимлид согласен, что нельзя?'], 'owner', '<leadplan', [
        'Yes: the release is blocked. No: the tech lead plans again with a note.',
        'Да: релиз заблокирован. Нет: техлид планирует снова с пояснением.',
      ]),
      asks(
        'alone',
        ['Are the tasks in BAAG still the same?', 'Задачи в BAAG всё ещё те же?'],
        'usable',
        '<leadplan',
        [
          'If somebody has changed them while the tech lead worked, this plan would write over that.',
          'Если их изменили, пока техлид работал, этот план затёр бы чужие изменения.',
        ],
      ),
      asks('usable', ['Can the plan be used?', 'План годится?'], 'todo', 'bad', [
        'All changes are in tasks, no number is there twice, the order works, and BAAG has taken it. An empty plan does not do if something was found wrong with the whole release.',
        'Все изменения входят в задачи, номера не повторяются, порядок верный, BAAG принял план. Пустой план не годится, если есть замечания ко всему релизу.',
      ]),
      asks(
        'bad',
        [
          `Is it the ${rounds}rd unusable plan in a row?`,
          rounds === 3 ? 'Третий негодный план подряд?' : `Уже ${rounds} негодных плана подряд?`,
        ],
        '<leadplan',
        '<six',
        [
          'No: the tech lead answers once more and hears why. Yes: the command ends, and the team lead starts it anew.',
          'Нет: техлид сразу отвечает ещё раз и знает почему. Да: команда кончается, тимлид запускает план заново.',
        ],
      ),
      asks('todo', ['Are there tasks to do?', 'Остались задачи?'], 'leaddo', 'leadfin', [
        'Sometimes there is nothing to build, such as after a transfer of the project.',
        'Бывает, что строить нечего, например после переноса проекта.',
      ]),
    ],
  },
  {
    id: 'task',
    title: ['Each task', 'Каждая задача'],
    steps: [
      agent('leaddo', lead, ['starts a task', 'запускает задачу'], 'latetask', [
        'Goes on with the one under way or takes the next one of the plan.',
        'Продолжает начатую или берёт следующую по плану.',
      ]),
      asks('latetask', ['Is it already published?', 'Релиз уже опубликован?'], 'held', 'known', late),
      asks(
        'known',
        ['Is it known how the last push ended?', 'Известно, чем кончился прошлый пуш?'],
        'arrived',
        'stop',
        [
          'If a push alone publishes the product and it broke off, the server has to say whether it arrived. Without an answer nothing new is built, because it could be missing in the product.',
          'Если продукт выходит одним пушем и пуш оборвался, сервер должен сказать, дошёл ли он. Без ответа новое не строят: в продукт оно могло бы уже не попасть.',
        ],
      ),
      asks(
        'arrived',
        ['Is {branch} where it was left?', '{branch} там, где её оставили?'],
        'halfway',
        'owner',
        [
          'The container asks the server here only if an earlier push broke off and nobody knows how it ended. Without an answer it goes by what its own copy of the branch knows.',
          'Здесь контейнер спрашивает сервер, только если прошлый пуш оборвался и неизвестно, чем он кончился. Без ответа он судит по своей копии ветки.',
        ],
      ),
      asks('halfway', ['Is it already built?', 'Начатая задача уже собрана?'], 'first', 'ready', [
        'If the work was interrupted at the tests or the check, no developer is started a second time. If somebody has changed the task in BAAG since, it is built anew.',
        'Если работа прервалась на тестах или проверке, разработчика не запускают второй раз. Если задачу с тех пор изменили в BAAG, её строят заново.',
      ]),
      asks(
        'ready',
        ['Is a task free to begin?', 'Есть задача, которой ничего не мешает?'],
        'git',
        'leadplan',
        ['All tasks that come before it are done.', 'Все задачи, после которых она идёт, уже готовы.'],
      ),
      asks('git', ['Does Git take commits?', 'Git принимает коммиты?'], 'build', 'stop', [
        'A trial before each work of a developer, so that nobody pays for it in vain.',
        'Пробный коммит перед каждой работой разработчика, чтобы не платить за неё зря.',
      ]),
      agent('build', developer, ['writes the code', 'пишет код'], 'able', [
        'Names the cause of what the last check has found and corrects it there, and proves every part with a command. If {branch} has moved on, also resolves the conflicts. Whoever has begun a task goes on with it, and the other program begins it anew.',
        'Называет причину замечаний прошлой проверки, исправляет её и доказывает каждую часть командой. Если {branch} разошлась с релизом, разрешает и конфликт слияния. Задачу продолжает тот, кто начал, а запасной начинает её заново.',
      ]),
      asks('able', ['Could the developer do it?', 'Разработчик справился?'], 'took', 'leadplan', [
        'No: the developer says that the task cannot be done like this.',
        'Нет: он сам сказал, что задачу так не сделать.',
      ]),
      asks('took', ['Has Git taken the files?', 'Git принял файлы?'], 'proven', 'third', [
        'If not, this counts as a return.',
        'Отказ Git считается возвратом.',
      ]),
      asks('proven', ['Is there a proof?', 'Есть доказательства?'], 'first', 'third', [
        'What works, the command that shows it, and what it printed. Without that nobody checks the task, and it counts as a return.',
        'Что работает, какой командой это показано и что она вывела. Без этого задачу не проверяют, и это считается возвратом.',
      ]),
      asks('first', ['Is the first look over?', 'Первую проверку уже прошла?'], 'big', 'tests', [
        'After an interruption the same look is not paid for twice. After a new plan, and after a refusal without a reason, everything is looked at again.',
        'После перерыва ту же проверку не делают дважды. После нового плана и после отказа без причины задачу смотрят заново целиком.',
      ]),
      program('tests', ['Tests in a clean copy', 'Тесты на чистой копии'], 'pass', [
        'Takes only what is in the commit. A copy that cannot be put together, and tests that do not end in time, count as failed. If the release is not in development with its mark any more, they are ended and do not count.',
        'Берёт только то, что попало в коммит. Копия, которую нельзя собрать, и тесты дольше предела считаются непрошедшими. Если релиз уже не в разработке с этой меткой, их обрывают и они не считаются.',
      ]),
      asks('pass', ['Did the tests pass?', 'Тесты прошли?'], 'narrow', 'third'),
      asks('narrow', ['Did a check send it back?', 'Проверка уже возвращала?'], 'recheck', 'check', [
        'Then only the corrections are checked, so that the work cannot be sent back for a new rare case each time.',
        'Тогда смотрят только исправления, чтобы работу не возвращали каждый раз за новый редкий случай.',
      ]),
      agent('recheck', tester, ['checks the corrections', 'смотрит исправления'], 'fixed', [
        'Repeats the steps of each finding and looks what the correction has changed. What is new there sends the work back only if it blocks.',
        'Повторяет шаги каждого замечания и смотрит, что изменило исправление. Новое возвращает работу, только если блокирует.',
      ]),
      asks('fixed', ['Is it corrected?', 'Исправлено?'], 'big', 'third'),
      agent('check', tester, ['checks the task', 'смотрит задачу'], 'risk', [
        'Never the program that wrote the code. Looks at all of it once, begins with the proof of the developer, and gives every finding a level. Level 3 goes into the report of the release. What was sent back before and is still not corrected sends the work back again, the third time only if it blocks.',
        'Код проверяет не та программа, которая его писала. Смотрит всю задачу один раз, начинает с доказательств разработчика и ставит каждому замечанию уровень. Замечания 3 уровня идут в отчёт по релизу. Что уже возвращали и всё ещё не исправили, снова возвращает работу, а в третий раз только если блокирует.',
      ]),
      asks('risk', ['Do findings send it back?', 'Замечания возвращают?'], 'third', 'big', [
        'Level 1 and 2 do. The third time only what blocks does: level 1, or something that does not work in ordinary use. What was wrong before the release already never does. The rest goes into the report. A refusal without a reason always sends the work back.',
        'Да при уровнях 1 и 2. В третий раз только если замечание блокирует: у него уровень 1 или обещанное не работает в обычном использовании. То, что было не так и до релиза, не возвращает никогда. Остальное идёт в отчёт. Отказ без причины возвращает всегда.',
      ]),
      asks('big', ['Is it a high-risk task?', 'Задача высоко\u00adрискованная?'], 'tests2', 'asked', [
        'The tech lead has marked it, a tester, or somebody in BAAG. It gets a second look at everything once, and not after each correction.',
        'Так её отметил техлид, проверяющий или кто-то в BAAG. Вторая полная проверка бывает один раз, а не после каждого исправления.',
      ]),
      program('tests2', ['Tests once more', 'Тесты ещё раз'], 'pass2', [
        'They run before every check, so that no tester looks at a version that fails. If the release is not in development with its mark any more, they are ended and do not count.',
        'Они идут перед каждой проверкой, чтобы проверяющий не смотрел версию, которая не работает. Если релиз уже не в разработке с этой меткой, их обрывают и они не считаются.',
      ]),
      asks('pass2', ['Did the tests pass?', 'Тесты прошли?'], 'second', 'third'),
      agent(
        'second',
        tester,
        ['looks once more with fresh eyes', 'смотрит ещё раз свежим взглядом'],
        'risk2',
        ['Does not know what the first check has found.', 'Не знает, что нашла первая проверка.'],
      ),
      asks('risk2', ['Do findings send it back?', 'Замечания возвращают?'], 'third', 'asked'),
      asks(
        'asked',
        ['Is the task in BAAG still the same?', 'Задача в BAAG всё ещё та же?'],
        'ok',
        '<leaddo',
        [
          'If somebody has changed it while it was built and checked, what was built does not count, and it begins anew.',
          'Если её изменили, пока её строили и проверяли, сделанное не считается и её начинают заново.',
        ],
      ),
      program('ok', ['Accepts the task', 'Принимает задачу'], 'left', [
        'The next task is built on it.',
        'Следующая задача строится уже на ней.',
      ]),
      asks('left', ['Are there more tasks?', 'Остались задачи?'], '<leaddo', 'leadfin'),
      asks(
        'third',
        attempts === 3
          ? ['Was it sent back three times?', 'Третий возврат?']
          : [`Was it sent back ${attempts} times?`, `Уже ${attempts} возвратов?`],
        '<leadplan',
        '<git',
        [
          'No: the developer corrects it. Yes: the tech lead chooses another way once. If it fails again, the owner is asked.',
          'Нет: разработчик исправляет. Да: техлид один раз выбирает другой путь. Если снова не выйдет, спросят владельца.',
        ],
      ),
    ],
  },
  {
    id: 'whole',
    title: ['The whole release', 'Сборка релиза'],
    steps: [
      agent('leadfin', lead, ['starts the last part', 'запускает сборку'], 'there', [
        'Only when all tasks are done and cover all changes.',
        'Только когда все задачи готовы и покрывают все изменения.',
      ]),
      asks(
        'there',
        ['Does {branch} have the finished release?', '{branch} уже содержит готовый релиз?'],
        'cmd',
        'server',
        [
          'Such as if the connection ended right after the push. If the command for publishing is still left to run, and the tasks or the settings have changed since the check, it is checked again first.',
          'Так бывает, если связь пропала сразу после пуша. Если команда публикации ещё не выполнена, а задачи или настройки с проверки изменились, сначала проверяют снова.',
        ],
      ),
      asks('server', ['Does the server of the code answer?', 'Сервер кода отвечает?'], 'stays', 'stop', [
        'Without an answer nothing is published. The next command asks again.',
        'Без ответа ничего не выходит. Следующая команда спросит снова.',
      ]),
      asks(
        'stays',
        ['Is {branch} where it was left?', '{branch} там, где её оставили?'],
        'before',
        'owner',
        [
          'If somebody has undone commits or rewritten the history, nothing is published before the owner decides. New commits of others are fine.',
          'Если кто-то откатил коммиты или переписал историю, без решения владельца ничего не выходит. Новые чужие коммиты не мешают.',
        ],
      ),
      asks(
        'before',
        ['Was exactly this checked already?', 'Именно это уже проверено?'],
        'ahead',
        'merge',
        [
          'The same work with the same {branch}, tasks and settings. Then the commit is not put together and checked a second time.',
          'Та же работа с той же {branch}, теми же задачами и настройками. Тогда коммит не собирают и не проверяют второй раз.',
        ],
      ),
      program('merge', ['Merges {branch} into the release', 'Сливает свежую {branch} в релиз'], 'joined'),
      asks('joined', ['Did the merge succeed?', 'Слияние прошло?'], 'stamp', 'clash'),
      asks('clash', ['Are there conflicts in files?', 'Конфликт в файлах?'], 'leadplan', 'stop', [
        'Yes: it becomes a task. No: Git itself could not do it.',
        'Да: он становится задачей. Нет: сам Git не смог.',
      ]),
      program(
        'stamp',
        ['Writes number, mark and description', 'Пишет номер, метку и описание'],
        'files',
        ['Nobody else writes these files.', 'Эти файлы пишет только контейнер.'],
      ),
      asks('files', ['Can these files be used?', 'Эти файлы годятся?'], 'seen', 'leadplan', [
        'BAAG has to be able to read the number and the mark, and Git has to take the files and leave them as they are.',
        'BAAG должен суметь прочитать номер и метку, а Git принять файлы и не изменить их.',
      ]),
      asks(
        'seen',
        ['Has the tech lead accepted this code?', 'Техлид уже принял этот код?'],
        'retest',
        'accept',
        [
          'The look is left out if nothing was planned to be built, or if the container knows that the tech lead has accepted exactly this code for this edition, with the same tasks and settings. If {branch} has changed since, it is other code. After an interruption or a new sending, and when all planned tasks were dropped, the tech lead may look although it would not be needed.',
          'Просмотра нет, если строить ничего не планировали или если контейнер знает, что техлид уже принял именно этот код для этой редакции, с теми же задачами и настройками. Если с тех пор изменилась {branch}, это уже другой код. После перерыва или новой отправки, а также когда все запланированные задачи сняты, техлид может посмотреть ещё раз, хотя это и не нужно.',
        ],
      ),
      agent('accept', techlead, ['accepts the release', 'принимает релиз'], 'lasting', [
        'Compares the whole release, together with {branch}, with the description and looks whether integration tests cover its cases. Writes what is missing as new tasks.',
        'Сверяет весь релиз вместе со свежей {branch} с описанием и смотрит, покрывают ли его случаи интеграционные тесты. Чего не хватает, записывает новыми задачами.',
      ]),
      asks(
        'lasting',
        ['Is the release still the same in BAAG?', 'Релиз в BAAG всё ещё тот же?'],
        'clear',
        'msg',
        [
          'If somebody has changed it or its tasks meanwhile, the answer does not count.',
          'Если релиз или его задачи тем временем изменили, ответ не считается.',
        ],
      ),
      asks('clear', ['Can the answer be used?', 'Ответ годится?'], 'fit', 'unclear', [
        'Not if it contradicts itself, names nothing that is missing, or its tasks cannot be used. If something is missing and no plan or no return is left, this is not asked: the release counts as sent back if that blocks, and otherwise goes on.',
        'Не годится, если он противоречит себе, не называет, чего не хватает, или его задачи нельзя взять. Если чего-то не хватает, а планы или возвраты уже кончились, это не проверяют: релиз возвращён, если это блокирует, а иначе идёт дальше.',
      ]),
      asks(
        'unclear',
        [
          `Is it the ${rounds}rd unusable answer in a row?`,
          rounds === 3 ? 'Третий негодный ответ подряд?' : `Уже ${rounds} негодных ответа подряд?`,
        ],
        '<leadfin',
        '<accept',
        [
          'No: the tech lead answers once more and hears why. Yes: the command ends, and the team lead starts it anew.',
          'Нет: техлид сразу отвечает ещё раз и знает почему. Да: команда кончается, тимлид запускает сборку заново.',
        ],
      ),
      asks('fit', ['Is the tech lead content?', 'Техлид принял?'], 'retest', 'enough', [
        'No: it writes tasks for what is missing. If what is missing blocks nothing, only once in each edition, and not the third time. After that it goes into the report, and the answer here is yes.',
        'Нет: он записывает новые задачи на то, чего не хватает. Если нехватка не блокирует, то только один раз за редакцию и не в третий раз. Дальше ответ «да», а нехватка идёт в отчёт.',
      ]),
      asks(
        'enough',
        attempts === 3
          ? ['Was the release sent back three times?', 'Третий возврат релиза?']
          : [`Was the release sent back ${attempts} times?`, `Уже ${attempts} возвратов релиза?`],
        'leadplan',
        '<leaddo',
        [
          'Returns by the tester count too, and the one of the tech lead for what blocks nothing does not. No: the new tasks are built and checked like the others. Yes: the owner is asked. Also yes if the plans of the edition are used up.',
          'Возвраты проверяющего тоже считаются, а единственный возврат техлида из-за того, что не блокирует, нет. Нет: новые задачи делают и проверяют, как остальные. Да: спросят владельца. Да и тогда, когда у редакции кончились планы.',
        ],
      ),
      program('retest', ['Tests of the whole release', 'Тесты всего релиза'], 'repass', [
        'In a clean copy together with {branch}. If the release is not in development with its mark any more, they are ended and do not count.',
        'На чистой копии вместе со свежей {branch}. Если релиз уже не в разработке с этой меткой, их обрывают и они не считаются.',
      ]),
      asks('repass', ['Did the tests pass?', 'Тесты прошли?'], 'checkall', 'leadplan'),
      agent('checkall', tester, ['checks the whole release', 'смотрит весь релиз'], 'good', [
        'Do the tasks work together, does everything that worked before still work, is all of the description there? Once all of it was looked at and sent back, it only looks at the corrections and at what has changed since. If one program wrote all of the code, the other one checks it.',
        'Работают ли задачи вместе, цело ли прежнее, всё ли из описания есть. Если весь релиз уже смотрели и вернули, смотрит только исправления и то, что изменилось с тех пор. Если весь код писала одна программа, проверяет другая.',
      ]),
      asks('good', ['Do findings send it back?', 'Замечания возвращают?'], 'leadplan', 'ahead', [
        'As with a task: the third time, or without a plan left, only what blocks does.',
        'Как у задачи: в третий раз или когда планы кончились, только то, что блокирует.',
      ]),
      program('ahead', ['Tells BAAG that the push is next', 'Сообщает BAAG: дальше отправка'], 'quick', [
        'Before the last question, so that nothing waits for the network between its answer and the push.',
        'До последнего вопроса, чтобы между ответом и отправкой уже ничего не ждало сеть.',
      ]),
      asks('quick', ['Did BAAG answer quickly?', 'BAAG ответил быстро?'], 'still', 'stop', [
        `An answer that was long on its way can be out of date. After ${tries} slow ones in a row nothing is sent, and the next command tries again. If it says that the release has changed, it counts in any case.`,
        `Пока ответ долго идёт, он устаревает. После ${tries} медленных подряд ничего не отправляют, а следующая команда пробует снова. Ответ, что релиз изменился, действует в любом случае.`,
      ]),
      asks('still', ['Is the release the same in BAAG?', 'Релиз в BAAG всё ещё тот же?'], 'push', 'msg', [
        'The check takes long, so BAAG is asked once more about the release and its tasks.',
        'Проверка идёт долго, поэтому BAAG ещё раз спрашивают о релизе и его задачах.',
      ]),
      program('push', ['Sends the release to {branch}', 'Отправляет релиз в {branch}'], 'pushed', [
        'Exactly the commit that was checked.',
        'Ровно тот коммит, который проверен.',
      ]),
      asks('pushed', ['Has {branch} surely taken it?', '{branch} точно приняла?'], 'cmd', 'server2'),
      asks('server2', ['Does the server of the code answer?', 'Сервер кода отвечает?'], 'moved', 'stop', [
        'Without an answer nobody knows whether the push has arrived. The next command looks at the branch first.',
        'Без ответа неизвестно, дошёл ли пуш. Следующая команда сначала посмотрит на ветку.',
      ]),
      asks('moved', ['Has {branch} moved on?', '{branch} изменилась?'], 'five', 'stop', [
        'No: the branch does not take the push.',
        'Нет: ветка просто не принимает пуш.',
      ]),
      asks(
        'five',
        [`Were there ${tries} attempts in a row?`, `Уже ${tries} попыток подряд?`],
        'msg',
        '<there',
        [
          'No: it is put together and checked with the new branch. Yes: the turn of the team lead ends, and it tries again later.',
          'Нет: собрать и проверить с новой веткой. Да: ход тимлида кончается, позже он попробует снова.',
        ],
      ),
      asks(
        'cmd',
        ['Is a command for publishing left to run?', 'Осталась команда публикации?'],
        'soon',
        'wait',
        [
          'A setting of the container for products that a push does not publish. It runs once for a commit.',
          'Настройка контейнера для продуктов, которым мало пуша в ветку. Для одного коммита выполняется один раз.',
        ],
      ),
      program(
        'soon',
        ['Tells BAAG that the command is next', 'Сообщает BAAG: дальше команда'],
        'server3',
        [
          'Before the last questions, so that nothing waits for the network between the answer and the command.',
          'До последних вопросов, чтобы между ответом и командой уже ничего не ждало сеть.',
        ],
      ),
      asks(
        'server3',
        ['Does the server of the code answer?', 'Сервер кода отвечает?'],
        'quick2',
        'stop',
        [
          'The push has arrived, but without an answer the command does not run. The next command tries again as long as the release is in development.',
          'Пуш уже дошёл, но без ответа команда не выполняется. Следующая команда попробует снова, пока релиз в разработке.',
        ],
      ),
      asks('quick2', ['Did both answer quickly?', 'Оба ответили быстро?'], 'intact', 'stop', [
        `The server of the code and BAAG. If one of them is slow, both are asked again. After ${tries} times the command does not run, and the next one tries again. An answer that something has changed counts in any case.`,
        `Сервер кода и BAAG. Если кто-то отвечает медленно, спрашивают снова обоих. После ${tries} раз команду не выполняют, следующая пробует снова. Ответ, что что-то изменилось, действует в любом случае.`,
      ]),
      asks(
        'intact',
        ['Is {branch} still where it was left?', '{branch} всё ещё там, где её оставили?'],
        'agrees',
        'owner',
        [
          'Asked at the last moment before the product changes for everybody.',
          'Последний взгляд перед тем, как продукт изменится для всех.',
        ],
      ),
      asks(
        'agrees',
        ['Is the release still the same in BAAG?', 'Релиз в BAAG всё ещё тот же?'],
        'publish',
        'msg',
        [
          'Nothing goes to everybody if the release or its tasks have changed meanwhile. If the product names exactly this release already and its tasks are the same, that is fine.',
          'Если релиз или его задачи тем временем изменились, для всех ничего не выходит. Если продукт уже назвал именно этот релиз и задачи те же, всё в порядке.',
        ],
      ),
      program(
        'publish',
        ['Runs the command for publishing', 'Выполняет команду публикации'],
        'published',
      ),
      asks('published', ['Did it work?', 'Команда сработала?'], 'wait', 'stop'),
      program('wait', ['Tells BAAG that it is published', 'Сообщает BAAG: опубликован'], 'reads', [
        'If a task came into BAAG too late, the container names it to the team lead.',
        'Если какая-то задача попала в BAAG слишком поздно, контейнер называет её тимлиду.',
      ]),
    ],
  },
  {
    id: 'product',
    title: ['Waiting for the product', 'Ожидание продукта'],
    steps: [
      program(
        'reads',
        ['Reads the number from the product once a minute', 'Читает номер у продукта раз в минуту'],
        'names',
        [
          'Begins at once and waits for nobody who still has to publish it.',
          'Начинает сразу и не ждёт тех, кто ещё выкладывает продукт.',
        ],
        studio,
      ),
      asks('names', ['Does it name this release?', 'Продукт назвал этот релиз?'], 'end', 'held', [
        'The number and the edition have to be the same, and the mark has to be one of this edition.',
        'Должны совпасть номер и редакция, а метка быть одной из меток этой редакции.',
      ]),
      asks(
        'held',
        ['Is {branch} where it was left?', '{branch} там, где её оставили?'],
        '<reads',
        'owner',
        [
          'The container looks every 10 minutes. If somebody has undone the release there, it blocks the release.',
          'Контейнер смотрит раз в 10 минут. Если релиз там откатили, он сам блокирует его.',
        ],
      ),
      end(
        'end',
        ['Implemented', 'Реализовано'],
        ['BAAG allows the next release.', 'BAAG открывает дорогу следующему релизу.'],
      ),
    ],
  },
  {
    id: 'turn',
    title: ['A turn of the team lead', 'Ход тимлида'],
    steps: [
      program('msg', ['Asks BAAG every 10 seconds', 'Спрашивает BAAG каждые 10 секунд'], 'isdev'),
      asks('isdev', ['Is a release in development?', 'Релиз в разработке?'], 'out', '<msg'),
      asks('out', ['Is it already published?', 'Он уже опубликован?'], 'reads', 'newly'),
      asks('newly', ['Was it just sent?', 'Его только что отправили?'], 'tell', 'busy'),
      asks('busy', ['Is the team lead at work?', 'Тимлид занят?'], '<msg', 'pause'),
      asks('pause', ['Is the pause over?', 'Пауза вышла?'], 'tell', '<msg', [
        'From one minute to four hours, twice as long each time while nothing changes.',
        'От 1 минуты до 4 часов: каждый раз вдвое дольше, пока ничего не меняется.',
      ]),
      program('tell', ['Writes to the team lead', 'Пишет тимлиду'], 'run', [
        'A new release gets a new session. If it is sent again or gets a next edition, the earlier one goes on.',
        'Новому релизу открывает новый сеанс. При повторной отправке и в следующей редакции продолжает прежний.',
      ]),
      {
        ...agent('run', lead, ['chooses the next command', 'выбирает следующую команду'], 'doubt', [
          'Usually the one that the container has named.',
          'Обычно ту, которую назвал контейнер.',
        ]),
        uses: undefined,
      },
      asks(
        'doubt',
        ['Does the lead see that it cannot be built?', 'Тимлид сам видит помеху в описании?'],
        'owner',
        'other',
        ['Such as a description that contradicts itself.', 'Например, описание противоречит себе.'],
      ),
      asks('other', ['Does another command still run?', 'Другая команда ещё идёт?'], '<run', 'keys', [
        'Two never work at once.',
        'Две сразу не работают.',
      ]),
      asks(
        'keys',
        ['Do the settings of Git show a key?', 'Настройки Git открывают ключи?'],
        'stop',
        'answers',
        ['Then the programs could read it.', 'Тогда программы могли бы их прочитать.'],
      ),
      asks('answers', ['Does BAAG answer?', 'BAAG отвечает?'], 'nowdev', 'stop', [
        'The container tries eight times in about ten minutes.',
        'Контейнер пробует 8 раз примерно за 10 минут.',
      ]),
      asks('nowdev', ['Is it still in development?', 'Релиз ещё в разработке?'], 'kept', '<msg', [
        'BAAG also refuses in the middle of a step if the release or its task has changed.',
        'BAAG отказывает и посреди шага, если релиз или его задача уже изменились.',
      ]),
      asks(
        'kept',
        ['Are the finished tasks in the copy?', 'Готовые задачи есть в копии?'],
        'step',
        'lost',
      ),
      program('lost', ['Opens the missing tasks again', 'Открывает пропавшие задачи снова'], 'step'),
      end('step', ['The step of the scheme', 'Шаг со схемы']),
      {
        ...agent('stop', lead, ['tells what is in the way', 'сообщает о помехе'], 'human', [
          'Ends its turn and names what only a person can correct.',
          'Заканчивает ход и называет, что может исправить только человек.',
        ]),
        uses: undefined,
      },
      person('human', ['Person', 'Человек'], ['removes it', 'убирает помеху'], '<msg', [
        'Signs in to a program or corrects a setting. The team lead tries again after a pause in any case.',
        'Например, входит в программу или чинит настройку. Тимлид в любом случае попробует снова после паузы.',
      ]),
    ],
  },
  {
    id: 'run',
    title: ['A run of an agent', 'Запуск агента'],
    steps: [
      asks(
        'some',
        ['Is a program left that may do it?', 'Осталась программа, которая может?'],
        'many',
        'stop',
        [
          'Each role has a first program and a reserve. The one that wrote a task does not check it. A program that fails is out until the end of the step.',
          'У роли есть основная и запасная. Задачу не проверяет та программа, что её писала. Сбой исключает программу до конца шага.',
        ],
      ),
      asks('many', ['Were there too many runs in all?', 'Общий предел запусков вышел?'], 'owner', 'ten', [
        `${most.all}, and ${most.each} more for each task.`,
        `${most.all} и ещё по ${most.each} на каждую задачу.`,
      ]),
      asks(
        'ten',
        [`${fruitless} runs in a row without an answer?`, `Уже ${fruitless} запусков подряд без ответа?`],
        'owner',
        'rests',
      ),
      asks('rests', ['Has one of them no limit now?', 'Есть программа без лимита?'], 'works', 'sleep', [
        'First the usual one, then the reserve. A task goes on with whoever has begun it.',
        'Сначала основная, потом запасная. Разработку продолжает тот, кто начал задачу.',
      ]),
      program('sleep', ['Waits for the end of the limit', 'Ждёт конца лимита'], '<many', [
        'Looks at least every 15 minutes.',
        'Проверяет хотя бы раз в 15 минут.',
      ]),
      {
        ...agent('works', ['Agent', 'Агент'], ['does its step', 'делает свой шаг'], 'indev', [
          'Up to {minutes} minutes. BAAG hears every 30 minutes that the work goes on, and is asked every 30 seconds whether it still may.',
          'До {minutes} минут. Раз в 30 минут BAAG узнаёт, что работа идёт, а раз в 30 секунд его спрашивают, нужна ли она ещё.',
        ]),
        uses: undefined,
      },
      asks(
        'indev',
        ['Is the release still in development?', 'Релиз ещё в разработке?'],
        'replied',
        '<msg',
        [
          'With the mark of this sending. If not, the program is ended at once. Nothing of its work is kept, it counts as no failure, and no other program takes over. Without an answer of BAAG the work goes on.',
          'С меткой этой отправки. Если нет, программу сразу обрывают. От её работы ничего не остаётся, сбоем это не считается, и запасная её не заменяет. Без ответа BAAG работа идёт дальше.',
        ],
      ),
      asks('replied', ['Has the agent answered?', 'Агент ответил?'], 'given', 'limited'),
      asks('limited', ['Has it reached its limit?', 'Дошёл до лимита?'], 'mark', 'broke'),
      program('mark', ['Notes when the limit ends', 'Запоминает, когда кончится лимит'], '<many', [
        'Such a run does not count.',
        'Такой запуск не считается.',
      ]),
      program('broke', ['Leaves the program out of the step', 'Исключает программу из шага'], '<some'),
      end('given', ['The step is ready', 'Шаг готов']),
    ],
  },
]

export type Way = { id: string; from: string; to: string; word?: 'yes' | 'no'; back?: true }
const steps = new Map(parts.flatMap((p) => p.steps).map((s) => [s.id, s]))
const way = (from: string, goal: string, word?: 'yes' | 'no'): Way => {
  const back = goal.startsWith('<')
  const to = back ? goal.slice(1) : goal
  return { id: `${from}-${word ?? to}`, from, to, ...(word && { word }), ...(back && { back }) }
}
export const ways: Way[] = [...steps.values()].flatMap(({ id, next }) =>
  !next
    ? []
    : typeof next === 'string'
      ? [way(id, next)]
      : 'yes' in next
        ? [way(id, next.yes, 'yes'), way(id, next.no, 'no')]
        : next.map((goal) => way(id, goal)),
)

// What the owner of the product describes of the steps after the push. Baag checks its form.
export type After = {
  first: string
  groups: { id: string }[]
  nodes: { id: string; group: string }[]
  links: { id: string; from: string; to: string }[]
}
export function scheme(
  language: string,
  names: { branch: string; minutes: number },
  after?: After,
): Omit<After, 'first'> {
  const words = (t: Text) =>
    t[language === 'ru' ? 1 : 0].replace(/\{(branch|minutes)\}/g, (_, name: keyof typeof names) =>
      String(names[name]),
    )
  const own = parts.map(({ id, title }) => ({ id, title: words(title) }))
  const nodes = parts.flatMap((p) =>
    p.steps.map(({ id, kind, who, title, text, uses }) => ({
      id,
      group: p.id,
      kind,
      title: words(title),
      ...(who && { who: words(who) }),
      ...(text && { text: words(text) }),
      ...(uses && { uses }),
    })),
  )
  const links = ways.map(({ word, ...w }) => ({
    ...w,
    ...(word && { word: words(word === 'yes' ? ['yes', 'да'] : ['no', 'нет']) }),
  }))
  if (!after) return { groups: own, nodes, links }
  const at = parts.findIndex((p) => p.id === 'product')
  return {
    groups: [...own.slice(0, at), ...after.groups, ...own.slice(at)],
    nodes: [...nodes, ...after.nodes],
    links: [...links, { id: 'wait-after', from: 'wait', to: after.first }, ...after.links],
  }
}

export type Run = {
  run: string
  state: 'open' | 'waiting' | 'done' | 'failed'
  node: string
  who?: string
  task?: number
  program?: string
  tokens?: number
  result?: string
  went?: string[]
}
// Goes through the description together with the command, and makes the runs of it. A step that
// is not in the description means that somebody has changed only one of the two.
export class Walk {
  at = ''
  // The step that is under way, with the ways that it has taken since.
  now?: Run
  // What Baag does not know yet, by run. Of a run that begins and ends in between it hears once.
  readonly news = new Map<string, Run>()
  readonly #name: () => string
  readonly #lost: (what: string) => void
  constructor(name: () => string, lost: (what: string) => void) {
    this.#name = name
    this.#lost = lost
  }
  #along(to: string, word?: 'yes' | 'no') {
    const found = ways.find((w) => w.from === this.at && w.word === word && (word || w.to === to))
    if (!found) return this.#lost(`${this.at} ${word ?? ''}→ ${to}`)
    this.now?.went?.push(found.id)
    this.at = found.to
  }
  // The command begins somewhere, or a part begins that shows a step in detail.
  begin(at: string) {
    this.at = at
  }
  // The next step. One of the container or of an agent is a run of its own.
  enter(id: string, about: Pick<Run, 'task' | 'program'> = {}) {
    if (this.at !== id) this.#along(id)
    this.end()
    this.at = id
    this.now = { run: this.#name(), state: 'open', node: id, ...about, went: [] }
    this.#tell()
  }
  // A command of the team lead. It can choose another one than the description expects.
  come(id: string) {
    if (this.at !== id && !ways.some((w) => w.from === this.at && w.to === id)) {
      this.end()
      this.at = id
    }
    this.enter(id)
  }
  // Another try of the same step.
  again(result: string) {
    const { node, task } = this.now!
    this.end({ state: 'failed', result })
    this.now = { run: this.#name(), state: 'open', node, ...(task && { task }), went: [] }
    this.#tell()
  }
  answer(id: string, yes: boolean) {
    if (this.at !== id) this.#along(id)
    if (this.at !== id) this.at = id
    this.#along('', yes ? 'yes' : 'no')
    return yes
  }
  // A step inside of the run, which is none of its own.
  pass(id: string) {
    if (this.at !== id) this.#along(id)
  }
  say(more: Partial<Run>) {
    if (!this.now) return
    Object.assign(this.now, more)
    this.#tell()
  }
  end(more: Partial<Run> = {}) {
    if (!this.now) return
    this.say({ state: 'done', ...(this.now.state === 'failed' && { state: 'failed' }), ...more })
    delete this.now
  }
  #tell() {
    this.news.set(this.now!.run, this.now!)
  }
}
