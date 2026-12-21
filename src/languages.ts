import { z } from 'zod'

// Names are shown in their own language, regardless of the current UI.
export const languages = { en: 'English', ru: 'Русский' } as const
export type Language = keyof typeof languages
export const languageSchema = z.enum(Object.keys(languages) as [Language, ...Language[]])
