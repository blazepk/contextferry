// MCP server, for apps that have no hooks: the model asks for context itself.
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import * as z from 'zod'
import { open, add, conversation, readConfig } from './store.js'
import { search, format, wrap } from './recall.js'

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

const text = value => ({ content: [{ type: 'text', text: value }] })
const withDb = async work => {
  const db = open()
  try { return await work(db) } finally { db.close() }
}

export function createServer() {
  const server = new McpServer({ name: 'contextferry', version }, {
    instructions: `Holds the user's earlier conversations from their other AI apps, stored on their computer. Call search_context first when the user refers to earlier work, asks to continue something, or asks about a topic they may have discussed elsewhere.`,
  })
  server.registerTool('search_context', {
    description: `Search the user's earlier conversations across all their AI apps. Use when they refer to earlier work or a topic they may have discussed elsewhere.`,
    inputSchema: z.object({
      query: z.string().min(1).describe('Topic words, e.g. "transformer attention heads"'),
      app: z.string().optional().describe('Only this app, e.g. claude-code, codex, chatgpt'),
      limit: z.number().int().min(1).max(20).optional(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, ({ query, app, limit }) => withDb(async db => {
    const { results, words } = await search(db, query, readConfig(), { app, limit })
    return text(results.length ? wrap(format(results, words)) : 'No earlier conversation matches.')
  }))
  server.registerTool('get_conversation', {
    description: 'Read the latest messages of one earlier conversation, using an id returned by search_context.',
    inputSchema: z.object({ conversation: z.string(), messages: z.number().int().min(1).max(100).optional() }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, ({ conversation: id, messages = 20 }) => withDb(db => {
    const rows = conversation(db, id, messages)
    const body = rows.map(m => `${m.role}: ${m.text.slice(0, 4000)}`).join('\n\n').replace(/<(\/?)contextferry/gi, '‹$1contextferry')
    return text(rows.length ? wrap(body) : 'No conversation has that id.')
  }))
  server.registerTool('save_context', {
    description: 'Save a short summary of this conversation so the user can continue it in another AI app. Use when the user asks to remember something or to hand work over.',
    inputSchema: z.object({
      summary: z.string().min(1).max(8000).describe('Goal, decisions, current state and next step'),
      app: z.string().min(1).max(40).describe('The app this conversation is in, e.g. chatgpt'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, ({ summary, app }) => withDb(db => {
    const saved = add(db, { app, session: `note-${randomUUID()}`, role: 'note', text: summary })
    return text(saved ? 'Saved.' : 'Nothing to save.')
  }))
  return server
}

export const serve = () => serveStdio(createServer)
