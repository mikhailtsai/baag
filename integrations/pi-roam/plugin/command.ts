#!/usr/bin/env node
// `baag` in the container. The person has a shell of the keeper. Everybody else asks it.
import { command } from './keeper.ts'
import { listen } from './serve.ts'
import { apart } from './users.ts'

const args = process.argv.slice(2)
if (!apart || process.getuid!() === 0) {
  if (args[0] === 'keeper') listen(Number(args[1]))
  else await import('./work.ts')
} else
  process.exitCode = await command(args).catch((e: Error) => {
    console.log('The keeper of the container does not answer: ' + e.message)
    return 1
  })
