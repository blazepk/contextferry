// Loads the real extension in Chromium against stand-in pages. No account or network is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createBridge, pairingCode, portOf } from '../../src/serve.js'
import { open, add, conversation } from '../../src/store.js'
import { sandbox } from '../helpers.js'

const extension = fileURLToPath(new URL('../../extension', import.meta.url))
const PAGES = {
  'https://chatgpt.com/c/chat-one': `<form><div id="prompt-textarea" contenteditable="true" role="textbox"></div></form>
    <div data-message-author-role="user">Plan a trip to Kyoto</div><div id="answer" data-message-author-role="assistant">Go in autumn</div>`,
  'https://chatgpt.com/c/chat-new-layout': `<form><textarea></textarea></form>
    <div data-chatgpt-search-unit-key="1:user">Best tea houses</div><div data-chatgpt-search-unit-key="2:assistant">Try Uji</div>`,
  'https://claude.ai/chat/chat-two': `<div contenteditable="true" role="textbox"></div>
    <div data-testid="user-message">Pack for snow</div><div data-is-streaming="false"><div data-cds="AssistantMessage">Bring boots</div></div>`,
  'https://chatgpt.com/': `<form><textarea></textarea></form><div data-message-role="user">private</div><div data-message-role="assistant">temporary</div>`,
}

test('the extension saves chats and adds context on click', async t => {
  const { dir, track } = sandbox(t)
  const code = await pairingCode()
  const db = track(open())
  add(db, { app: 'claude-code', session: 'c1', role: 'user', text: 'Explain the transformer architecture', ts: 1000 })
  add(db, { app: 'claude-code', session: 'c1', role: 'assistant', text: 'We chose eight attention heads.', ts: 2000 })
  const server = createBridge(code)
  await new Promise((resolve, reject) => server.on('error', reject).listen(portOf(code), '127.0.0.1', resolve))
  t.after(() => server.close())

  const context = await chromium.launchPersistentContext(path.join(dir, 'profile'), {
    channel: 'chromium', headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  })
  try {
    await context.route(/^https:/, route => {
      const body = PAGES[route.request().url()]
      return body ? route.fulfill({ contentType: 'text/html', body: `<!doctype html><body>${body}</body>` }) : route.abort()
    })
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const popup = await context.newPage()
    await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`)
    await popup.getByText('Not paired').waitFor()
    await popup.getByLabel('Pairing code').fill(code)
    await popup.getByRole('button', { name: 'Save' }).click()
    await popup.getByText('Connected.').waitFor()

    for (const [url, box] of [['https://chatgpt.com/c/chat-one', '[contenteditable]'], ['https://chatgpt.com/', 'textarea'], ['https://claude.ai/chat/chat-two', '[contenteditable]']]) {
      const page = await context.newPage()
      await page.goto(url)
      const composer = page.locator(box)
      await composer.pressSequentially('Continue the transformer architecture topic')
      const add = page.getByRole('button', { name: 'Add to message' })
      await add.waitFor()
      const read = () => composer.evaluate(el => el.value ?? el.innerText)
      assert.ok(!(await read()).includes('eight attention'), 'nothing is added before the click')
      await add.click()
      assert.match(await read(), /^Continue the transformer[\s\S]*eight attention heads[\s\S]*<\/contextferry>/)
      if (url.endsWith('chat-one')) {
        await page.locator('#answer').evaluate(el => { el.textContent = 'Go in autumn, for the leaves' })
      }
      const id = url.match(/chat-\w+$/)?.[0]
      if (id) {
        await page.bringToFront()
        for (let i = 0; i < 60 && conversation(db, id).length < 2; i++) await page.waitForTimeout(250)
        assert.equal(conversation(db, id).length, 2, `${id} was saved`)
      }
    }
    assert.equal(conversation(db, 'chat-one')[1].text, 'Go in autumn, for the leaves')

    const page = await context.newPage()
    await page.goto('https://chatgpt.com/c/chat-new-layout')
    for (let i = 0; i < 60 && conversation(db, 'chat-new-layout').length < 2; i++) await page.waitForTimeout(250)
    assert.equal(conversation(db, 'chat-new-layout')[1].text, 'Try Uji')
    assert.equal(db.prepare(`SELECT count(*) AS n FROM messages WHERE text IN ('private', 'temporary')`).get().n, 0)
  } finally {
    await context.close()
  }
})
