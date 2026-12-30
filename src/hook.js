// Runs inside Claude Code and Codex. Both send the same JSON on stdin.
// UserPromptSubmit: recall, then store the prompt. Stop: store the final answer.
import fs from 'node:fs'
import path from 'node:path'
import { open, add, forget, home, readConfig, isIgnored } from './store.js'
import { recall, markServed, format, wrap } from './recall.js'
import { enabled, embedPending } from './embed.js'
import { isScripted } from './import.js'
import { clean } from './text.js'

export async function handle(app, input) {
  const { hook_event_name: event, session_id: session, cwd = '' } = input
  if (!session) return undefined
  const config = readConfig()
  if (isIgnored(cwd, config)) return undefined
  if (config.ignoreHeadless && process.env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli') return undefined
  const db = open()
  try {
    if (event === 'UserPromptSubmit') {
      // Notifications and app-written turns arrive through this hook too; they are not the user asking.
      const prompt = clean(input.prompt ?? '')
      if (!prompt) return undefined
      const { words, results } = await recall(db, prompt, config, { session })
      add(db, { app, session, role: 'user', text: prompt, project: cwd })
      if (!results.length) return undefined
      markServed(db, session, results)
      return { hookSpecificOutput: { hookEventName: event, additionalContext: wrap(format(results, words)) } }
    }
    if (event === 'Stop') {
      // A script started inside an editor looks human until its log exists.
      if (app === 'claude-code' && config.ignoreHeadless && await isScripted(input.transcript_path)) {
        forget(db, { session })
        return undefined
      }
      add(db, { app, session, role: 'assistant', text: input.last_assistant_message ?? '', project: cwd })
      // A cold Ollama can take longer than a hook may; the next successful run embeds the backlog.
      if (enabled(db, config)) await embedPending(db, config, { limit: 8, timeout: 3000 }).catch(() => {})
    }
    return undefined
  } finally {
    db.close()
  }
}

/** Never breaks the host app: every failure is logged and the prompt goes through. */
export async function runHook(app) {
  try {
    let raw = ''
    for await (const chunk of process.stdin.setEncoding('utf8')) raw += chunk
    const output = await handle(app, JSON.parse(raw))
    if (output) process.stdout.write(JSON.stringify(output))
  } catch (error) {
    try {
      const log = path.join(home(), 'errors.log')
      if (fs.existsSync(log) && fs.statSync(log).size > 200_000) fs.rmSync(log)
      fs.appendFileSync(log, `${new Date().toISOString()} ${app} ${error?.message}\n`, { mode: 0o600 })
    } catch { /* nothing left to do */ }
  }
}
