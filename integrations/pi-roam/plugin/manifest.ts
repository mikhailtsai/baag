// What Baag accepts at the version address, as in src/version.ts of the studio. The container
// does not have that file, so a test compares the two.
export const isCommit = (value: unknown) =>
  typeof value === 'string' && /^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(value)
// Why Baag would not read this file. The container has written the release and the edition.
export function unreadable(text: string): 'version' | 'size' | undefined {
  if (Buffer.byteLength(text) > 16 * 1024) return 'size'
  const { version } = JSON.parse(text)
  if (version === undefined) return
  const name = typeof version === 'string' ? version.trim() : ''
  if (!name || [...name].length > 90 || /\p{C}/u.test(name)) return 'version'
}
