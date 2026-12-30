// The side of the keeper. It is a file of its own, because Pi Roam bundles what the plugin
// imports, and a file in a bundle does not know where it lies.
import { spawn } from 'node:child_process'
import { chmodSync, chownSync, rmSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { answer, path, type Question, type Reply } from './keeper.ts'
import { reviews } from './review.ts'

function serve(socket: Socket) {
  const say = (reply: Reply) => socket.writable && socket.write(JSON.stringify(reply) + '\n')
  socket.on('error', () => {})
  let asked = false
  const lines = createInterface({ input: socket })
  // It repeats an error of the socket.
  lines.on('error', () => {})
  lines.on('line', (line) => {
    if (asked) return
    asked = true
    let q: Question
    try {
      q = JSON.parse(line)
    } catch {
      return void socket.destroy()
    }
    if (!q || typeof q !== 'object') return void socket.destroy()
    if (!('args' in q))
      return void answer(q)
        .then(
          (answer) => say({ answer }),
          (e: Error) => say({ error: e.message }),
        )
        .finally(() => socket.end())
    // No program can get such a character.
    const args = Array.isArray(q.args) ? q.args.map((arg) => String(arg).replaceAll('\0', '')) : []
    if (args[0] === 'setup') {
      say({ out: 'Only the person sets this up: docker compose exec pi-roam baag setup\n', code: 1 })
      return void socket.end()
    }
    const child = spawn(process.execPath, [join(import.meta.dirname, 'work.ts'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding('utf8').on('data', (out: string) => say({ out }))
    // A command ends with whoever has called it. This side stays open to answer, so the end
    // of the other one is what counts.
    for (const event of ['end', 'close']) socket.on(event, () => child.kill('SIGKILL'))
    child.on('error', (e) => say({ out: e.message + '\n' }))
    child.on('close', (code) => {
      say({ code: code ?? 1 })
      socket.end()
    })
  })
}
// Whether the owner has sent a version for a review. It goes on next to the work on a release.
function watch() {
  let said = ''
  // The same trouble, such as no network, is written once.
  const note = (text: string) => {
    if (text && text !== said) console.error('[review] ' + text)
    said = text
  }
  const look = () =>
    void reviews().then(
      () => note(''),
      (e: Error) => note(e.message),
    )
  look()
  setInterval(look, 15000)
}
export function listen(group: number) {
  rmSync(path, { force: true })
  const server = createServer({ allowHalfOpen: true }, serve)
  server.listen(path, () => {
    chownSync(path, 0, group)
    chmodSync(path, 0o660)
    watch()
  })
}
