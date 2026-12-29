// Adds or removes our two hooks in an app's settings file, leaving everything else alone.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('./cli.js', import.meta.url))
const MARK = '--contextferry' // how we recognise our own entries later

const APPS = {
  'claude-code': {
    file: () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json'),
    hook: { type: 'command', command: 'node', args: [CLI, 'hook', 'claude-code', MARK], timeout: 10 },
    mcp: `claude mcp add --scope user contextferry -- node "${CLI}" mcp`,
    after: 'Restart Claude Code.',
  },
  codex: {
    file: () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'hooks.json'),
    hook: { type: 'command', command: `node "${CLI}" hook codex ${MARK}`, timeout: 10 },
    mcp: `codex mcp add contextferry -- node "${CLI}" mcp`,
    after: 'Restart Codex, then run /hooks and approve the two contextferry hooks. Codex ignores them until you do.',
  },
}

const ours = hook => [hook.command, ...(hook.args ?? [])].join(' ').includes(MARK)

function without(settings) {
  const hooks = {}
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    const kept = groups.map(g => (g.hooks?.some(ours) ? { ...g, hooks: g.hooks.filter(h => !ours(h)) } : g)).filter(g => !g.hooks || g.hooks.length)
    if (kept.length) hooks[event] = kept
  }
  const { hooks: _, ...rest } = settings
  return Object.keys(hooks).length ? { ...rest, hooks } : rest
}

export function configure(appName, { remove = false, dryRun = false } = {}) {
  const app = APPS[appName]
  if (!app) throw new Error(`Setup supports: ${Object.keys(APPS).join(', ')}. For other apps see the README.`)
  const file = app.file()
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  let settings
  try { settings = before.trim() ? JSON.parse(before) : {} } catch { throw new Error(`${file} is not valid JSON, so it was left unchanged`) }
  const next = without(settings)
  if (!remove) {
    next.hooks = { ...next.hooks }
    for (const event of ['UserPromptSubmit', 'Stop']) next.hooks[event] = [...(next.hooks[event] ?? []), { hooks: [app.hook] }]
  }
  if (!dryRun && (before || !remove)) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    if (before) fs.copyFileSync(file, `${file}.contextferry-backup`)
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2) + '\n')
    fs.renameSync(`${file}.tmp`, file)
  }
  return { file, app, hooks: next.hooks }
}
