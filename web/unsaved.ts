// Text that somebody has typed and not saved. The page asks before it replaces its
// data by itself. New data may rebuild a view, and the text would be gone. Such a form
// carries data-draft. A search, a value to try and a field that outlives new data do not.
type Field = HTMLInputElement | HTMLTextAreaElement
const before = new Map<Field, string>()
const other = ['checkbox', 'radio', 'file', 'button', 'submit', 'reset', 'range', 'color']
const isField = (target: EventTarget | null): target is Field =>
  (target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && !other.includes(target.type))) &&
  !!target.closest('[data-draft]')

for (const event of ['focusin', 'beforeinput'])
  document.addEventListener(
    event,
    ({ target }) => {
      if (isField(target) && !before.has(target)) before.set(target, target.value)
    },
    true,
  )
let sent: Field[] = []
document.addEventListener(
  'submit',
  ({ target }) => {
    sent = [...before.keys()].filter((field) => field.form === target)
  },
  true,
)
// The page has loaded what a form has saved.
export function saved() {
  for (const field of sent) before.set(field, field.value)
  sent = []
}
export function unsaved() {
  for (const field of before.keys()) if (!field.isConnected) before.delete(field)
  return [...before].some(([field, value]) => field.value !== value && !field.disabled)
}
