// Text that somebody has typed and not saved. The page asks before it replaces its
// data by itself: a view may be rebuilt then, and the text would be gone.
type Field = HTMLInputElement | HTMLTextAreaElement
const before = new Map<Field, string>()
const other = ['checkbox', 'radio', 'file', 'button', 'submit', 'reset', 'range', 'color']
const isField = (target: EventTarget | null): target is Field =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && !other.includes(target.type))

// A search or a value to try is no draft. A field with data-kept outlives new data.
const draft = (field: Field) => !field.closest('[data-view], [data-kept]')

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
  return [...before].some(([field, value]) => field.value !== value && draft(field))
}
