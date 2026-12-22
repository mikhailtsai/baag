export const types: Readonly<Record<string, string>> = {
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  txt: 'text/plain',
  json: 'application/json',
  svg: 'image/svg+xml',
}
export const sitePolicy =
  "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; worker-src 'none'; object-src 'none'"
export function typeOf(path: string) {
  const ext = path.split('.').at(-1)!
  return Object.hasOwn(types, ext) ? types[ext] + ';charset=utf-8' : undefined
}
