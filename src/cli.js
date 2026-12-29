#!/usr/bin/env node
import { parseArgs } from 'node:util'
import path from 'node:path'

const HELP = `contextferry: one local memory for all your AI apps

  setup <claude-code|codex> [--dry-run]   capture and recall automatically
  remove <claude-code|codex>              undo setup
  import <claude-code|codex|file>         load existing history, or conversations.json from an export
  search <words> [--app <name>]           search every conversation
  show <conversation>                     print one conversation
  embed                                   turn on search by meaning (needs Ollama)
  stats                                   what is stored
  ignore <folder>                         never store conversations from this folder
  forget --conversation <id> | --project <folder> | --all
  serve                                   run the bridge for the browser extension
  mcp                                     run the MCP server (your app starts this)
`

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'hook') return (await import('./hook.js')).runHook(rest[0])
  if (command === 'serve') return (await import('./serve.js')).serveBridge()
  if (command === 'mcp') return (await import('./mcp.js')).serve()

  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean' }, all: { type: 'boolean' },
      app: { type: 'string' }, conversation: { type: 'string' }, project: { type: 'string' },
    },
  })
  const target = positionals.join(' ')
  const need = what => { if (!target) throw new Error(`Usage: contextferry ${command} ${what}`) }

  if (command === 'setup' || command === 'remove') {
    need('<claude-code|codex>')
    const { configure } = await import('./setup.js')
    const { file, app, hooks } = configure(target, { remove: command === 'remove', dryRun: values['dry-run'] })
    if (values['dry-run']) return console.log(`Would write these hooks to ${file}:\n${JSON.stringify(hooks ?? {}, null, 2)}`)
    if (command === 'remove') return console.log(`Removed contextferry from ${file}. Your stored conversations are untouched.`)
    return console.log(`Updated ${file}\n${app.after}\n\nOptional, lets the model search on its own too:\n  ${app.mcp}`)
  }

  const store = await import('./store.js')
  const { search, format } = await import('./recall.js')
  if (!command || command === 'help' || command === '--help') return console.log(HELP)
  const config = store.readConfig()
  if (command === 'ignore') {
    need('<folder>')
    const folder = path.resolve(target)
    store.writeConfig({ ignoreProjects: [...new Set([...config.ignoreProjects, folder])] })
    return console.log(`Conversations in ${folder} will not be stored. To delete existing ones: contextferry forget --project "${folder}"`)
  }

  const db = store.open()
  try {
    if (command === 'import') {
      need('<claude-code|codex|file>')
      const show = (done, total) => process.stderr.isTTY && process.stderr.write(`\r${done}/${total} files`)
      const { files, failed, added } = await (await import('./import.js')).importFrom(db, target, config, show)
      if (process.stderr.isTTY) process.stderr.write('\n')
      console.log(`Added ${added} messages from ${files} files${failed ? `; ${failed} files could not be read` : ''}`)
    } else if (command === 'search') {
      need('<words>')
      const { results, words } = await search(db, target, config, { app: values.app })
      console.log(results.length ? format(results, words, { user: 200, assistant: 400 }) : 'No matches')
    } else if (command === 'show') {
      need('<conversation>')
      const rows = store.conversation(db, target, 1000)
      console.log(rows.length ? rows.map(m => `--- ${m.role}, ${new Date(m.ts).toLocaleString()}\n${m.text}`).join('\n\n') : 'No conversation has that id')
    } else if (command === 'stats') {
      const rows = store.stats(db)
      if (rows.length) console.table(rows.map(r => ({ ...r, latest: new Date(r.latest).toLocaleString() })))
      else console.log('Nothing stored yet. Start with: contextferry import claude-code')
      console.log(`Stored in ${store.home()}`)
    } else if (command === 'embed') {
      const { embedPending } = await import('./embed.js')
      let total = 0
      for (let n; (n = await embedPending(db, config)); ) {
        total += n
        if (process.stderr.isTTY) process.stderr.write(`\r${total} messages`)
      }
      console.log(`\nEmbedded ${total} messages with ${config.embedModel}. New ones are embedded as you chat.`)
    } else if (command === 'forget') {
      if ([values.conversation, values.project, values.all].filter(Boolean).length !== 1) throw new Error('Choose one: --conversation <id>, --project <folder> or --all')
      console.log(`Deleted ${store.forget(db, { session: values.conversation, project: values.project, all: values.all })} messages`)
    } else {
      throw new Error(`Unknown command "${command}"\n\n${HELP}`)
    }
  } finally {
    db.close()
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
