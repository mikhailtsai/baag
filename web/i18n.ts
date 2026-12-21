import { languages, type Language } from '../src/languages.ts'
export { languages, type Language }
import ru from './locales/ru.ts'

// English source messages are also the fallback. A suffix after "|" distinguishes
// contexts that share the same English text. Never pass graph text to msg().
export type Message = keyof typeof ru
const catalogs: Partial<Record<Language, Partial<Record<Message, string>>>> = { ru }
function supported(value: string | null): value is Language {
  return !!value && Object.hasOwn(languages, value)
}
export function resolveLocale(link: string | null, saved: string | null, browser: string): Language {
  const preferred = browser.split('-')[0].toLowerCase()
  return supported(link) ? link : supported(saved) ? saved : supported(preferred) ? preferred : 'en'
}
const preference = 'baag.interface'
function currentLanguage(): Language {
  if (typeof window === 'undefined') return 'en'
  let saved = null
  try {
    saved = localStorage.getItem(preference)
  } catch {
    /* restricted browser */
  }
  const link = new URLSearchParams(location.search).get('lang')
  const lang = resolveLocale(link, saved, navigator.language)
  if (supported(link)) remember(lang)
  return lang
}
function remember(value: Language) {
  try {
    localStorage.setItem(preference, value)
  } catch {
    /* the URL still works */
  }
}
export const locale = currentLanguage()
export function switchLanguage(value: string) {
  if (!supported(value) || value === locale) return
  remember(value)
  const url = new URL(location.href)
  url.searchParams.set('lang', value)
  location.assign(url)
}
export function msg(key: Message, language: Language = locale): string {
  return catalogs[language]?.[key] ?? key.split('|', 1)[0]
}
