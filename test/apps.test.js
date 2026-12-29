import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { CLI, run, sandbox } from './helpers.js'

const project = path.join(os.homedir(), 'some-project')
const event = (session_id, hook_event_name, rest) => JSON.stringify({ session_id, hook_event_name, cwd: project, ...rest })
const jsonl = (file, rows) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n'))
}

test('a Claude Code conversation reaches Codex through the real hook commands', async t => {
  const { env } = sandbox(t)
  await run(['hook', 'claude-code'], { env, input: event('c1', 'UserPromptSubmit', { prompt: 'Design the transformer architecture' }) })
  await run(['hook', 'claude-code'], { env, input: event('c1', 'Stop', { last_assistant_message: 'We settled on eight attention heads.' }) })
  const { code, stdout } = await run(['hook', 'codex'], { env, input: event('x1', 'UserPromptSubmit', { prompt: 'Continue the transformer architecture work' }) })
  assert.equal(code, 0)
  const output = JSON.parse(stdout).hookSpecificOutput
  assert.equal(output.hookEventName, 'UserPromptSubmit')
  assert.match(output.additionalContext, /claude-code[\s\S]*eight attention heads/)
})

test('a broken hook never blocks the host app', async t => {
  const { env } = sandbox(t)
  fs.mkdirSync(env.CONTEXTFERRY_HOME, { recursive: true })
  fs.writeFileSync(path.join(env.CONTEXTFERRY_HOME, 'context.sqlite'), 'this is not a database, it is a text file that is long enough')
  for (const input of ['not json', event('c1', 'UserPromptSubmit', { prompt: 'hello' })]) {
    const { code, stdout } = await run(['hook', 'codex'], { env, input })
    assert.deepEqual([code, stdout], [0, ''])
  }
  assert.ok(fs.readFileSync(path.join(env.CONTEXTFERRY_HOME, 'errors.log'), 'utf8').includes('codex'))
})

test('ignored folders are not stored', async t => {
  const { env } = sandbox(t)
  await run(['ignore', project], { env })
  await run(['hook', 'codex'], { env, input: event('x1', 'UserPromptSubmit', { prompt: 'secret merger plan' }) })
  assert.match((await run(['stats'], { env })).stdout, /Nothing stored/)
})

test('eight apps writing at once lose nothing', async t => {
  const { env } = sandbox(t)
  await Promise.all(Array.from({ length: 8 }, (_, i) => run(['hook', 'codex'], { env, input: event(`s${i}`, 'UserPromptSubmit', { prompt: `unique message ${i}` }) })))
  assert.match((await run(['stats'], { env })).stdout, /│ 8 +│ 8 +│/)
})

test('imports local logs, keeps final answers only, and can be repeated', async t => {
  const { env } = sandbox(t)
  const c = (type, content, more) => ({ type, sessionId: 'c1', cwd: project, timestamp: '2026-01-01T00:00:00Z', message: { role: type, content }, ...more })
  jsonl(path.join(env.CLAUDE_CONFIG_DIR, 'projects/p/c1.jsonl'), [
    c('user', 'real question'), c('assistant', [{ type: 'text', text: 'let me look' }]),
    c('user', [{ type: 'tool_result', content: 'file dump' }]), c('assistant', [{ type: 'text', text: 'final answer' }]),
    c('user', 'a peer wrote this', { origin: { kind: 'peer' } }), c('user', 'meta', { isMeta: true }),
  ])
  const x = (type, payload) => ({ type, timestamp: '2026-01-02T00:00:00Z', payload })
  jsonl(path.join(env.CODEX_HOME, 'sessions/2026/01/02/a.jsonl'), [
    x('session_meta', { id: 'x1', cwd: project, source: 'cli' }), x('event_msg', { type: 'user_message', message: 'codex question' }),
    x('event_msg', { type: 'agent_message', message: 'codex answer' }),
  ])
  jsonl(path.join(env.CODEX_HOME, 'sessions/2026/01/02/sub.jsonl'), [
    x('session_meta', { id: 'x2', cwd: project, source: { subagent: 'review' } }), x('event_msg', { type: 'user_message', message: 'machine prompt' }),
  ])
  assert.match((await run(['import', 'claude-code'], { env })).stdout, /Added 2 /)
  assert.match((await run(['import', 'codex'], { env })).stdout, /Added 2 /)
  assert.match((await run(['import', 'codex'], { env })).stdout, /Added 0 /)
  assert.doesNotMatch((await run(['show', 'c1'], { env })).stdout, /let me look|file dump|peer/)
})

test('imports ChatGPT and Claude data exports', async t => {
  const { dir, env } = sandbox(t)
  const file = path.join(dir, 'conversations.json')
  const node = (id, parent, role, text) => ({ id, parent, message: { author: { role }, create_time: 1.7e9, content: { parts: [text] } } })
  fs.writeFileSync(file, JSON.stringify([
    { id: 'g1', create_time: 1.7e9, current_node: 'b', mapping: { a: node('a', null, 'user', 'mango chutney recipe'), b: node('b', 'a', 'assistant', 'use ripe mangoes'), old: node('old', 'a', 'assistant', 'discarded draft') } },
    { uuid: 'w1', chat_messages: [{ sender: 'human', text: 'hello claude', created_at: '2026-01-01T00:00:00Z' }] },
  ]))
  assert.match((await run(['import', file], { env })).stdout, /Added 3 /)
  assert.match((await run(['search', 'mango chutney'], { env })).stdout, /chatgpt[\s\S]*ripe mangoes/)
})

test('setup keeps existing settings, is repeatable, and remove restores them', async t => {
  const { env } = sandbox(t)
  const file = path.join(env.CLAUDE_CONFIG_DIR, 'settings.json')
  const original = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(original))
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
  await run(['setup', 'claude-code', '--dry-run'], { env })
  assert.deepEqual(read(), original)
  await run(['setup', 'claude-code'], { env })
  await run(['setup', 'claude-code'], { env })
  assert.equal(read().hooks.Stop.length, 2)
  assert.equal(read().hooks.UserPromptSubmit.length, 1)
  await run(['remove', 'claude-code'], { env })
  assert.deepEqual(read(), original)
  fs.writeFileSync(file, '{ broken')
  assert.equal((await run(['setup', 'claude-code'], { env })).code, 1)
  assert.equal(fs.readFileSync(file, 'utf8'), '{ broken')
})

test('an MCP app can save, search and read', async t => {
  const { env } = sandbox(t)
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], env }))
  t.after(() => client.close())
  const call = async (name, args) => (await client.callTool({ name, arguments: args })).content[0].text
  assert.deepEqual((await client.listTools()).tools.map(x => x.name).sort(), ['get_conversation', 'save_context', 'search_context'])
  assert.equal(await call('save_context', { summary: 'Chose eight attention heads', app: 'chatgpt' }), 'Saved.')
  const found = await call('search_context', { query: 'attention heads' })
  assert.match(found, /chatgpt[\s\S]*Chose eight/)
  assert.match(await call('get_conversation', { conversation: found.match(/conversation (note-[\w-]+)/)[1] }), /Chose eight/)
})
