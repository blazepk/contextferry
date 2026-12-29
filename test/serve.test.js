import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createBridge, pairingCode } from '../src/serve.js'
import { open, conversation } from '../src/store.js'
import { sandbox } from './helpers.js'

async function bridge(t) {
  const { track } = sandbox(t)
  const code = await pairingCode()
  const server = createBridge(code)
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const good = { authorization: `Bearer ${code}`, origin: 'chrome-extension://abc' }
  const post = (path, body, headers = good) => new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, host: '127.0.0.1', path, method: 'POST', headers }, res => {
      let text = ''
      res.on('data', d => (text += d)).on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(typeof body === 'string' ? body : JSON.stringify(body))
  })
  return { post, good, db: () => track(open()) }
}

test('only the paired extension is answered', async t => {
  const { post, good } = await bridge(t)
  assert.equal((await post('/status', {})).status, 200)
  assert.equal((await post('/status', {}, { ...good, authorization: 'Bearer wrong' })).status, 403)
  assert.equal((await post('/status', {}, { ...good, origin: 'https://evil.example' })).status, 403)
  assert.equal((await post('/status', {}, { ...good, host: 'evil.example' })).status, 403)
  assert.equal((await post('/status', {}, { authorization: good.authorization })).status, 403)
  assert.equal((await post('/constructor', {})).status, 404)
  assert.equal((await post('/capture', 'nonsense')).status, 400)
  assert.equal((await post('/capture', { app: 'other', session: 's', question: 'a', answer: 'b' })).status, 400)
})

test('a longer version of an answer replaces the partial one', async t => {
  const { post, db } = await bridge(t)
  const exchange = answer => ({ app: 'chatgpt', session: 'g1', question: 'Name the planets', answer })
  await post('/capture', exchange('Mercury, Venus'))
  await post('/capture', exchange('Mercury, Venus, Earth and Mars'))
  assert.deepEqual(conversation(db(), 'g1').map(m => m.text), ['Name the planets', 'Mercury, Venus, Earth and Mars'])
})

test('a saved web chat is offered in another chat, and the draft itself is not stored', async t => {
  const { post, db } = await bridge(t)
  await post('/capture', { app: 'chatgpt', session: 'g1', question: 'Explain transformer attention', answer: 'Heads look at different positions.' })
  const { body } = await post('/recall', { app: 'claude.ai', session: 'tab', draft: 'More about transformer attention' })
  assert.equal(body.sources[0].app, 'chatgpt')
  assert.match(body.context, /different positions/)
  assert.equal(conversation(db(), 'tab').length, 0)
})
