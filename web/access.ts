import type { AccessChange } from '../src/store.ts'
import { msg, type Message } from './i18n.ts'

const titles: Record<AccessChange['action'], Message> = {
  invited: 'Invited',
  joined: 'Joined the project',
  role: 'Role changed',
  removed: 'Removed from the project',
  connected: 'Connection created',
  revoked: 'Connection closed',
  grantOwner: 'Ownership granted',
  versionSource: 'Version address changed',
}
const roles: Record<string, Message> = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' }
const scopes: Record<string, Message> = {
  read: 'Read only',
  write: 'Prepare changes',
  work: 'Do the work',
}
// One line for the owner: who or what it is about, and what was before.
export function accessText({ action, subject }: AccessChange) {
  let about: Record<string, string | null> = {}
  try {
    about = JSON.parse(subject)
  } catch {
    // Earlier versions kept only an ID or the address.
    about = { name: subject }
  }
  const role = (r?: string | null) => (r ? msg(roles[r] ?? 'Viewer') : '')
  const before = role(about.from)
  const after = role(about.to ?? about.role)
  // How many keys of this connection still work.
  const keys = action === 'revoked' && about.keys
  const parts = [
    msg(keys ? 'One key of a connection revoked' : titles[action]),
    about.label ?? about.name,
    about.person,
    about.scope && msg(scopes[about.scope] ?? 'Read only'),
    before && after ? before + ' → ' + after : before || after,
    action === 'versionSource' && (about.url ?? (about.name ? '' : msg('No version address'))),
    // The start is enough to tell two connections with one name apart.
    about.connection?.slice(0, 8),
    keys && msg('Keys that still work') + ': ' + keys,
  ]
  return parts.filter(Boolean).join(' · ')
}
