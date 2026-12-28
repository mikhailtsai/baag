// What Baag accepts at the version address, as in src/version.ts of the studio. The container
// does not have that file, so a test compares the two.
export const isCommit = (value: unknown) =>
  typeof value === 'string' && /^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(value)
// Why Baag would not read this file, as the product publishes it. The container has written the
// release, the edition and the mark.
export function unreadable(file: Buffer | string): 'json' | 'version' | 'size' | undefined {
  if (Buffer.byteLength(file) > 16 * 1024) return 'size'
  let known
  try {
    known = JSON.parse(String(file))
  } catch {}
  if (typeof known !== 'object' || !known || Array.isArray(known)) return 'json'
  const { version } = known
  if (version === undefined) return
  const name = typeof version === 'string' ? version.trim() : ''
  if (!name || [...name].length > 90 || /\p{C}/u.test(name)) return 'version'
}
// The file with other values for these fields, or without those that are undefined. Everything
// else stays as it is written, also a number that JavaScript would round or shorten.
export function replaced(text: string, fields: Record<string, unknown>): string {
  // The types of TypeScript do not know the source of a value yet.
  const { rawJSON } = JSON as unknown as { rawJSON: (source: string) => unknown }
  const written = (_: string, value: unknown, { source }: { source?: string } = {}) =>
    source === undefined ? value : rawJSON(source)
  return JSON.stringify({ ...JSON.parse(text, written), ...fields }, null, 2) + '\n'
}
