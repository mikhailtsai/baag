import { Worker } from 'node:worker_threads'
import {
  actionInput,
  response,
  sameShape,
  type Action,
  type Application,
  type State,
} from './contract.ts'

// The watchdog is outside the interpreter. Poisoned workers are discarded.
// One short bounded queue per product process keeps CPU usage predictable.
export class Engine {
  private worker?: Worker
  private tail: Promise<unknown> = Promise.resolve()
  private count = 0
  private closed = false
  close() {
    this.closed = true
    void this.worker?.terminate()
  }
  async run(app: Application, state: State, request: Action) {
    if (this.closed || this.count >= 24) throw Error('Service busy')
    const input = actionInput.parse(request)
    this.count++
    const work = this.tail.then(() => this.evaluate(app.server, JSON.stringify({ state, ...input })))
    this.tail = work.catch(() => {})
    try {
      const result = response.parse(JSON.parse(await work))
      if (!sameShape(app.initial, result.state) || !sameShape(result.state, app.initial))
        throw Error('Server state does not match the model')
      return result
    } finally {
      this.count--
    }
  }
  private createWorker() {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), {
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 64 },
    })
    const discard = () => {
      if (this.worker === worker) this.worker = undefined
    }
    worker.on('error', discard)
    worker.on('exit', discard)
    return worker
  }
  private evaluate(server: string, args: string) {
    if (this.closed) throw Error('Stopped')
    const worker = (this.worker ??= this.createWorker())
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => finish(), 2000)
      const failed = () => finish()
      const finish = (message?: string | null) => {
        clearTimeout(timer)
        worker.off('message', finish)
        worker.off('error', failed)
        worker.off('exit', failed)
        if (message === undefined) {
          this.worker = undefined
          void worker.terminate()
        }
        if (message) resolve(message)
        else reject(Error('Product action failed'))
      }
      worker.once('message', finish)
      worker.once('error', failed)
      worker.once('exit', failed)
      worker.postMessage({ server, args })
    })
  }
}
