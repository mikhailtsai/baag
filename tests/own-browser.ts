import assert from 'node:assert/strict'
import type { Browser } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { fixture } from './fixture.ts'
import { invite, polling, uninvited } from './enroll.ts'
import { hash } from '../src/store.ts'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { apply, publish, ref } from '../src/workflow.ts'
import { control, status } from '../src/delivery/control.ts'
import { connect, identity, pairing } from '../src/runner/client.ts'

// The owner opens what an own checker reported for each verified example.
export async function ownEvidence(browser: Browser) {
  const f = await fixture(true)
  const page = await browser.newPage({ viewport: { width: 390, height: 900 }, locale: 'en-US' })
  page.setDefaultTimeout(6000)
  try {
    const post = async (path: string, data: unknown) => {
      const res = await page.request.post(f.origin + '/api/' + path, {
        data,
        headers: { Origin: f.origin },
      })
      assert.ok(res.ok())
      return res.json()
    }
    await post('login', { name: 'operator', password: uid() })
    const { id } = await post('projects', { name: 'Forma Studio', graph: studio() })
    const p = f.store.read(id)
    const owner = { name: 'operator', user: 'operator', channel: 'web', role: 'owner' } as const
    apply(p, { op: 'build', base: 0, name: 'Test', branches: [ref(p.branches[0])] }, owner)
    publish(p, p.candidates[0], owner, uid(), Date.now())
    f.store.save(p)
    const act = (c: Parameters<typeof control>[3]) =>
      f.store.tx(() => control(f.store, p, owner, c, Date.now()))
    const runner = async (harness: 'agent' | 'checker') => {
      const key = identity()
      const send = connect(f.origin, id, key)
      const profile = { name: harness, machine: uid(), harness, version: '1' }
      await send(pairing(key, profile, invite(act, harness)))
      uninvited(f.store, id, hash(key.key))
      act({ op: 'admit', runner: hash(key.key), code: key.code })
      return {
        id: hash(key.key),
        async finish(output: unknown) {
          const { lease } = await polling(send, profile)()
          assert.ok(lease)
          await send({ op: 'start', lease })
          await send({ op: 'finish', lease, clean: true, output })
        },
      }
    }
    const agent = await runner('agent')
    const checker = await runner('checker')
    const plan = f.store.tx(() => status(f.store, p, true, Date.now())).plan!
    act({
      op: 'launch',
      engine: 'agent',
      assigned: [agent.id, checker.id],
      plan: plan.id,
      maxStarts: plan.tasks.length,
      consent: true,
    })
    const built = { reference: { kind: 'commit', id: 'c'.repeat(40) } }
    for (const task of plan.tasks)
      if (task.phase !== 'verify') await agent.finish(task.phase === 'build' ? built : 'A brief')
    const digest = f.store
      .tx(() => status(f.store, p, true, Date.now()))
      .jobs!.find((j) => j.id === 'build')!.digest!
    await checker.finish({
      digest,
      checks: plan.checks.map(({ key }, i) => ({
        key,
        passed: true,
        ...(i ? {} : { evidence: 'Shown: <b>One credit returned</b>' }),
      })),
    })
    await page.goto(f.origin + '/?project=' + id + '&view=delivery')
    const result = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Verified result', exact: true }),
    })
    await result.getByText('Evidence for each example').click()
    // The words of the checker are text, never markup.
    await result.getByText('Shown: <b>One credit returned</b>', { exact: true }).waitFor()
    await result.getByText(plan.checks[0].expected).first().waitFor()
    assert.equal(
      await result.getByText('The checker confirmed this example without a comment.').count(),
      plan.checks.length - 1,
    )
    await result.screenshot({ path: 'test-results/own-evidence.png' })
    // After the next release the history still opens it.
    apply(p, { op: 'branch', name: 'Next', base: 1 }, owner)
    const branch = p.branches.at(-1)!
    const fields = { title: 'Next policy' }
    apply(p, { op: 'patch', branch: ref(branch), item: 'refund', fields, note: 'Next' }, owner)
    apply(p, { op: 'build', base: 1, name: 'Next', branches: [ref(branch)] }, owner)
    publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
    f.store.save(p)
    await page.reload()
    const history = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Build history', exact: true }),
    })
    await history.getByText('Evidence for each example').click()
    await history.getByText('Shown: <b>One credit returned</b>', { exact: true }).waitFor()
    await history.getByText('c'.repeat(40), { exact: true }).waitFor()
    assert.equal(await result.count(), 0)
    await history.screenshot({ path: 'test-results/history-evidence.png' })
    const { token } = await post('projects/' + id + '/connect', { op: 'key', scope: 'read' })
    const client = new Client({ name: 'Evidence', version: '1' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    )
    const answer = await client.callTool({ name: 'delivery', arguments: { release: 1, limit: 1 } })
    await client.close()
    const past = JSON.parse((answer.content as { text: string }[])[0].text)
    assert.deepEqual(past.result, built)
    assert.equal(past.evidence.total, plan.checks.length)
    assert.equal(past.evidence.items[0].evidence, 'Shown: <b>One credit returned</b>')
    console.log('OK: evidence of an own checker for each verified example')
  } finally {
    await page.close()
    f.close()
  }
}
