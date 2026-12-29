// Local bridge for the browser extension. Listens on this computer only and needs a pairing code.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, randomInt, timingSafeEqual, createHash } from 'node:crypto'
import { open, add, home, readConfig } from './store.js'
import { recall, format, wrap } from './recall.js'
import { clean, excerpt } from './text.js'
import { enabled, embedPending } from './embed.js'

const APPS = new Set(['chatgpt', 'claude.ai'])

/** The port is part of the code: any fixed port may be taken or reserved on someone's computer. */
export async function pairingCode() {
  const file = path.join(home(), 'pairing-code')
  if (!fs.existsSync(file)) {
    fs.mkdirSync(home(), { recursive: true, mode: 0o700 })
    try {
      fs.writeFileSync(file, `${await freePort()}.${randomBytes(24).toString('base64url')}`, { flag: 'wx', mode: 0o600 })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  return fs.readFileSync(file, 'utf8').trim()
}

export const portOf = code => Number(code.split('.')[0])

async function freePort() {
  for (let i = 0; i < 50; i++) {
    const port = randomInt(20_000, 48_000)
    const probe = http.createServer()
    const free = await new Promise(done => probe.on('error', () => done(false)).listen(port, '127.0.0.1', () => done(true)))
    if (!free) continue
    await new Promise(done => probe.close(done))
    return port
  }
  throw new Error('No free local port found')
}

const digest = value => createHash('sha256').update(value).digest()

/** Web pages cannot fake Origin or Host, so this also stops hostile sites and DNS rebinding. */
function allowed(req, code) {
  const host = req.headers.host?.replace(/:\d+$/, '')
  return host === '127.0.0.1'
    && /^(chrome|moz)-extension:\/\//.test(req.headers.origin ?? '')
    && timingSafeEqual(digest(req.headers.authorization ?? ''), digest(`Bearer ${code}`))
}

async function readJson(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1_000_000) throw Object.assign(new Error('Too large'), { status: 413 })
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const routes = {
  '/status': () => ({ ok: true }),

  '/recall': async (db, config, { app, session, draft }) => {
    const prompt = clean(draft)
    const { words, results } = await recall(db, prompt, config, { session: `${session}` })
    return {
      context: results.length ? wrap(format(results, words)) : '',
      sources: results.map(r => ({ id: r.id, app: r.app, ts: r.ts, title: excerpt((r.note ?? r.user ?? r.assistant).text, words, 90) })),
    }
  },

  '/capture': async (db, config, { app, session, question, answer }) => {
    if (!APPS.has(app) || typeof session !== 'string' || !session) throw Object.assign(new Error('Bad request'), { status: 400 })
    const now = Date.now()
    add(db, { app, session, role: 'user', text: question, ts: now - 1 })
    // A page can pause mid-answer. When the longer version arrives, it replaces the shorter one.
    const last = db.prepare(`SELECT id, text FROM messages WHERE app = ? AND session = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(app, session)
    const next = clean(answer)
    if (last && next !== last.text && next.startsWith(last.text)) db.prepare('DELETE FROM messages WHERE id = ?').run(last.id)
    const stored = add(db, { app, session, role: 'assistant', text: answer, ts: now })
    if (stored && enabled(db, config)) await embedPending(db, config, { limit: 8, timeout: 10_000 }).catch(() => {})
    return { stored }
  },
}

export function createBridge(code) {
  return http.createServer(async (req, res) => {
    const reply = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (!allowed(req, code)) return reply(403, { error: 'Not paired' })
    const route = req.method === 'POST' && Object.hasOwn(routes, req.url) && routes[req.url]
    if (!route) return reply(404, { error: 'Not found' })
    let db
    try {
      const body = await readJson(req)
      db = open()
      reply(200, await route(db, readConfig(), body))
    } catch (error) {
      reply(error.status ?? (error instanceof SyntaxError ? 400 : 500), { error: error.message })
    } finally {
      db?.close()
    }
  })
}

export async function serveBridge() {
  const code = await pairingCode()
  const server = createBridge(code)
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE'
      ? `Port ${portOf(code)} is in use. If contextferry is not already running, delete ${path.join(home(), 'pairing-code')} and pair again.`
      : error.message)
    process.exitCode = 1
  })
  server.listen(portOf(code), '127.0.0.1', () => console.log(`Ready for the browser extension. Keep this window open.\nPairing code: ${code}`))
}
