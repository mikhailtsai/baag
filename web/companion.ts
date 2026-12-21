import { graphSchema, type Graph } from '../src/graph.ts'
import { checkSources, presentationSchema } from '../src/presentation.ts'

// This independently authored reading guide is for the first BAAG snapshot,
// which predates the optional presentation field. Never select by name or IDs.
const edition = '6faf1defa7dcf930c275ea02fd6ef2e0235f2576d42fd95678462f7bf122a32e'
const guide = presentationSchema.parse({
  overview:
    'Сейчас BAAG помогает описать продукт и согласовать требования. В первую версию также включены планы по созданию прототипов, автоматизации разработки и облачному сервису.',
  topics: [
    {
      title: 'Команда готовит изменения, вы решаете, что принять',
      stage: 'available',
      outcome:
        'Вы работаете над описанием в отдельной ветке, сами или с агентом. На карте видны связанные процессы, экраны и правила. Утвердить версию может только владелец в браузере.',
      example:
        'Вы просите агента изменить условия возврата. Он готовит предложение и присылает ссылку. Пока вы его не приняли, действующие требования остаются прежними.',
      items: ['W5', 'W6', 'E2', 'E3', 'E4', 'RL1', 'RL3', 'RL4'],
    },
    {
      title: 'Вы выбираете, какие модели получат данные',
      stage: 'available',
      outcome:
        'Владелец установки назначает модели для сравнения правил, подготовки текста и анализа изображений. Для внешнего запроса нужны согласие владельца проекта и свободный лимит.',
      example:
        'Можно заменить Jev на Gemini Decision для проверки условий. Выбор модели для изображений сохранится. Сама модель не может утвердить релиз.',
      items: ['E7', 'M1', 'M2', 'M5', 'ON4', 'I1', 'E19'],
    },
    {
      title: 'Изменение интерфейса можно будет попробовать заранее',
      stage: 'planned',
      outcome:
        'До сборки кандидата команда покажет сценарий на прототипе. Замечания вернутся в требования. Для изменения поведения агента можно будет сравнить диалоги, для оптимизации запроса — результаты и скорость.',
      example:
        'Вы нажимаете название проекта и видите форму создания. В прототипе пробуете выпадающее меню и просите сохранять открытую страницу. Это условие войдёт в проверку готовой системы.',
      items: ['W8', 'W9', 'E11', 'RL2', 'V3', 'W18'],
    },
    {
      title: 'Платформа сможет организовать реализацию и поставку',
      stage: 'planned',
      outcome:
        'Система составит план и найдёт исполнителей с нужными возможностями. Для публикации в рабочей среде потребуется отдельный допуск. Описаны также облачный сервис и учёт расходов.',
      example:
        'Если есть машина для тестирования, но нет разрешения на публикацию, система покажет, где остановилась работа. Публикации не произойдёт.',
      items: ['K2', 'P1', 'W15', 'F3', 'W19', 'W24'],
    },
  ],
  consideration:
    'Подходит ли вам, что в первую версию требований уже войдут прототипы, автоматическая реализация и облачный сервис? Если вы хотите пока закрепить только редактор, верните кандидата и попросите отделить будущие функции.',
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
