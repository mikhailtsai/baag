import { parentPort } from 'node:worker_threads'
import { getQuickJS } from 'quickjs-emscripten'

// Fresh guest runtime per action. No host objects, imports, async jobs, OS,
// storage, credentials, or network bindings are provided to guest code.
const engine = await getQuickJS()
const channel = parentPort!
channel.on('message', ({ server, args }: { server: string; args: string }) => {
  const vm = engine.newContext()
  try {
    vm.runtime.setMemoryLimit(8 * 1024 * 1024)
    vm.runtime.setMaxStackSize(192 * 1024)
    const stop = performance.now() + 80
    vm.runtime.setInterruptHandler(() => performance.now() > stop)
    const evaluated = vm.evalCode(
      '"use strict";JSON.stringify((\n' + server + '\n)(JSON.parse(' + JSON.stringify(args) + ')))',
    )
    if (evaluated.error) {
      evaluated.error.dispose()
      channel.postMessage(null)
      return
    }
    const value = evaluated.value
    try {
      const json = vm.typeof(value) === 'string' ? vm.getString(value) : ''
      channel.postMessage(json.length && json.length <= 45000 ? json : null)
    } finally {
      value.dispose()
    }
  } finally {
    vm.dispose()
  }
})
