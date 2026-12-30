import test from 'node:test'
import assert from 'node:assert/strict'
import { clean, redact, terms, refersBack, excerpt } from '../src/text.js'

test('machine-written turns are not stored as conversation', () => {
  for (const raw of [
    '[external_agent_tool_result] Async agent launched successfully. agentId: abc',
    '<agent-message from="afdc6c28a0ff281a6"> [Subagent hand-back] done </agent-message>',
    '[SYSTEM NOTIFICATION - NOT USER INPUT] This is an automated background-task event.',
  ]) assert.equal(clean(raw), '', raw.slice(0, 30))
})

test('secrets are removed before storage', () => {
  const samples = {
    openai: 'sk-proj-' + 'a1B2'.repeat(8),
    github: 'ghp_' + 'x'.repeat(36),
    aws: 'AKIA' + 'ABCD1234'.repeat(2),
    jwt: ['eyJhbGciOiJI', 'eyJzdWIiOiIx', 'abcdefghijkl'].join('.'),
  }
  for (const [name, secret] of Object.entries(samples)) assert.ok(!redact(`key is ${secret} ok`).includes(secret), name)
  assert.equal(redact('postgres://bob:hunter22@db/app'), 'postgres://bob:[redacted]@db/app')
  assert.equal(redact('DB_PASSWORD=hunter22x'), 'DB_PASSWORD=[redacted]')
  assert.ok(!redact('-----BEGIN RSA PRIVATE KEY-----\nabc').includes('abc'))
})

test('ordinary prose is not redacted', () => {
  const prose = 'The token budget is large, and password rules matter. See https://example.com/a:b'
  assert.equal(redact(prose), prose)
})

test('injected blocks, private blocks and app-made messages are not stored', () => {
  assert.equal(clean('hello <contextferry>old stuff</contextferry>world'), 'hello world')
  assert.equal(clean('a <private>salary</private>b'), 'a b')
  assert.equal(clean('<command-name>/clear</command-name>'), '')
  assert.equal(clean('# Context from my IDE setup:\n\n## Open tabs:\n- a.js\n\n## My request for Codex:\nfix it'), 'fix it')
  assert.equal(clean(null), '')
})

test('terms keep topic words, including other scripts', () => {
  assert.deepEqual(terms("Let's continue our transformer architecture discussion"), ['transformer', 'architecture'])
  assert.deepEqual(terms('ध्यान तंत्र'), ['ध्यान', 'तंत्र'])
})

test('phrases that point back are recognised', () => {
  assert.ok(refersBack('pick up where we left off'))
  assert.ok(!refersBack('write a sorting function'))
})

test('excerpts are centred on the match', () => {
  const cut = excerpt('x '.repeat(500) + 'needle' + ' y'.repeat(500), ['needle'], 200)
  assert.ok(cut.includes('needle') && cut.length <= 202)
})
