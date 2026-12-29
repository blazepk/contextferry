// Reads history that already exists: local session logs and official data exports.
// Each reader yields { app, session, role, text, project, ts }.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { add, transaction, isIgnored } from './store.js'

function* files(dir, depth = 6) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory() && depth) yield* files(full, depth - 1)
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) yield full
  }
}

async function* records(file, wanted) {
  const lines = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity })
  for await (const line of lines) {
    if (!wanted.some(w => line.includes(w))) continue
    try { yield JSON.parse(line) } catch { /* a line still being written */ }
  }
}

const joined = content => (typeof content === 'string' ? content : (content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n'))

/** Keeps each prompt and the last answer before the next one, as the live hooks do. */
async function* turns(messages) {
  let answer
  for await (const m of messages) {
    if (m.role === 'assistant') { answer = m; continue }
    if (answer) yield answer
    answer = undefined
    yield m
  }
  if (answer) yield answer
}

/** Whether a Claude Code log was started by `claude -p` in a script, rather than typed by the user. */
export async function isScripted(file) {
  if (!file || !fs.existsSync(file)) return false
  for await (const r of records(file, ['"type":"user"'])) {
    if (r.type !== 'user' || r.isMeta) continue
    // Editor extensions also use the SDK, but mark what the user typed as human.
    return r.entrypoint === 'sdk-cli' || (r.promptSource === 'sdk' && r.origin?.kind !== 'human')
  }
  return false
}

export async function* readClaudeCode(file) {
  for await (const r of records(file, ['"type":"user"', '"type":"assistant"'])) {
    if ((r.type !== 'user' && r.type !== 'assistant') || r.isSidechain || r.isMeta || r.isCompactSummary) continue
    if (r.type === 'user' && r.origin?.kind && r.origin.kind !== 'human') continue
    const content = r.message?.content
    if (Array.isArray(content) && content.some(b => b.type === 'tool_result')) continue
    const text = joined(content)
    if (text) yield { app: 'claude-code', session: r.sessionId, role: r.type, text, project: r.cwd ?? '', ts: Date.parse(r.timestamp) }
  }
}

export async function* readCodex(file) {
  let meta
  for await (const r of records(file, ['"session_meta"', '"user_message"', '"agent_message"'])) {
    const p = r.payload
    if (r.type === 'session_meta') {
      if (typeof p.source === 'object' || p.source === 'exec') return // a subagent or script, not the user
      meta ??= p
    } else if (r.type === 'event_msg' && meta && (p.type === 'user_message' || p.type === 'agent_message')) {
      yield { app: 'codex', session: meta.id, role: p.type === 'user_message' ? 'user' : 'assistant', text: p.message, project: meta.cwd ?? '', ts: Date.parse(r.timestamp) }
    }
  }
}

function* chatgptMessages(chat) {
  const branch = []
  for (let id = chat.current_node; id && chat.mapping[id]; id = chat.mapping[id].parent) branch.push(chat.mapping[id].message)
  for (const m of branch.reverse()) {
    const role = m?.author?.role
    if ((role !== 'user' && role !== 'assistant') || m.metadata?.is_visually_hidden_from_conversation) continue
    const text = (m.content?.parts ?? []).filter(p => typeof p === 'string').join('\n')
    if (text) yield { app: 'chatgpt', session: chat.conversation_id ?? chat.id, role, text, ts: (m.create_time ?? chat.create_time) * 1000 }
  }
}

function* claudeAiMessages(chat) {
  for (const m of chat.chat_messages) {
    const text = m.text || joined(m.content)
    if (text) yield { app: 'claude.ai', session: chat.uuid, role: m.sender === 'human' ? 'user' : 'assistant', text, ts: Date.parse(m.created_at) }
  }
}

/** conversations.json from a ChatGPT or Claude data export. */
export async function* readExport(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!Array.isArray(data)) throw new Error('Expected conversations.json from a ChatGPT or Claude data export')
  for (const chat of data) {
    if (chat.mapping) yield* turns(chatgptMessages(chat))
    else if (chat.chat_messages) yield* turns(claudeAiMessages(chat))
    else throw new Error('Unrecognised export: expected ChatGPT or Claude conversations')
  }
}

const SOURCES = {
  'claude-code': {
    // Only top-level files: deeper ones are subagent logs.
    list: () => [...files(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects'), 1)],
    read: readClaudeCode,
  },
  codex: { list: () => [...files(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions'))], read: readCodex },
}

export async function importFrom(db, source, config, progress = () => {}) {
  const known = SOURCES[source]
  if (!known && !fs.existsSync(source)) throw new Error(`Unknown source "${source}". Use claude-code, codex, or a path to conversations.json`)
  const list = known ? known.list() : [source]
  let added = 0
  let failed = 0
  for (const [i, file] of list.entries()) {
    progress(i + 1, list.length)
    const batch = []
    try {
      if (source === 'claude-code' && config.ignoreHeadless && await isScripted(file)) continue
      for await (const m of known ? turns(known.read(file)) : readExport(file)) if (!isIgnored(m.project, config)) batch.push(m)
    } catch (error) {
      if (!known) throw error
      failed++
    }
    if (batch.length) transaction(db, () => { for (const m of batch) if (add(db, m)) added++ })
  }
  return { files: list.length, failed, added }
}
