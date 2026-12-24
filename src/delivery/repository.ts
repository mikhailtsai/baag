import { z } from 'zod'
import { equal, ensure, id, title } from '../graph.ts'
import { maxPackageBytes, maxSourceBytes } from '../limits.ts'
import { hash } from '../store.ts'
import { stableJson } from './plan.ts'

// Paths are explicit UTF-8 text files relative to a pinned commit. No globs,
// control files, case collisions or platform-dependent path interpretation.
const path = z
  .string()
  .min(1)
  .max(180)
  .refine((s) =>
    s
      .split('/')
      .every(
        (part) =>
          /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part) &&
          !part.endsWith('.') &&
          !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      ),
  )
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const sha = z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/)
function distinct(paths: string[]) {
  const names = paths.map((p) => p.toLowerCase())
  return (
    new Set(names).size === names.length &&
    !names.some((n) => names.some((other) => other.startsWith(n + '/')))
  )
}
export const paths = z.array(path).min(1).max(48).refine(distinct)
export const manifest = z
  .object({
    name: title,
    base: sha,
    adapter: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .optional(),
    files: z
      .array(z.object({ path, digest: digest.nullable() }).strict())
      .min(1)
      .max(48),
  })
  .strict()
  .refine(
    (v) =>
      distinct(v.files.map((f) => f.path)) &&
      (v.adapter || v.files.some((f) => f.path === 'public/index.html')),
  )
export type Manifest = z.infer<typeof manifest>
export const sourceKey = (m: Manifest) => hash(stableJson(m))
export type Scope = { project: string; release: number; plan: string; source: Manifest }
const file = z
  .object({
    path,
    text: z
      .string()
      .max(maxSourceBytes)
      .refine((v) => !v.includes('\0') && Buffer.from(v).toString('utf8') === v),
  })
  .strict()
export const files = z
  .array(file)
  .min(1)
  .max(48)
  .refine((list) => distinct(list.map((f) => f.path)))
export type Files = z.infer<typeof files>
export const changes = z.object({ changes: files }).strict()
const bundle = z
  .object({
    format: z.literal('baag-repository-1'),
    project: id,
    release: z.number().int().positive(),
    plan: digest,
    source: manifest,
    files,
    web: files.optional(),
  })
  .strict()
export type Bundle = z.infer<typeof bundle>
export function webFiles(p: Bundle) {
  return p.web ?? p.files.filter((f) => f.path.startsWith('public/'))
}
export function inspectBundle(data: unknown, scope?: Scope) {
  const p = bundle.parse(data)
  ensure(
    !scope ||
      (p.project === scope.project &&
        p.release === scope.release &&
        p.plan === scope.plan &&
        equal(p.source, scope.source)),
    'The package or its criteria changed',
    409,
  )
  ensure(
    equal(
      p.files.map((f) => f.path),
      p.source.files.map((f) => f.path),
    ) && !!p.source.adapter === !!p.web,
    'Files differ from the allowed list',
  )
  const web = webFiles(p)
  ensure(
    web.some((f) => f.path === 'public/index.html' && f.text.trim()) &&
      web.every((f) => /^public\/.+\.(?:css|js|mjs|html|txt|json|svg)$/.test(f.path)),
    'A static site under public/ is required',
  )
  ensure(Buffer.byteLength(stableJson(p)) <= maxPackageBytes, 'Package too large')
  return p
}
export function changedPaths(b: Bundle) {
  return b.files.filter((f, i) => hash(f.text) !== b.source.files[i].digest).map((f) => f.path)
}
