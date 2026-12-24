import { isIP } from 'node:net'
import { ensure } from './graph.ts'

// Marks every studio answer, so a runner can tell it from a proxy in front.
export const studioHeader = 'x-baag-studio'

// Only exact origins are eligible for WebAuthn, cookies and signed packets.
// No Host or Forwarded header can choose the identity of this installation.
export function studioOrigin(value: string) {
  const url = new URL(value)
  const host = url.hostname
  const dns =
    !isIP(host) &&
    host.length <= 253 &&
    host.includes('.') &&
    host.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  ensure(
    url.origin === value &&
      (host === 'localhost'
        ? ['http:', 'https:'].includes(url.protocol)
        : dns && url.protocol === 'https:'),
    'Use http://localhost:7410 or an HTTPS origin with a DNS name, without a path',
  )
  return url
}
