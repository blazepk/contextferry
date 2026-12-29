import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url))

/** A private home folder, so tests never touch real data or settings. */
export function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contextferry-test-'))
  const opened = []
  t.after(() => {
    for (const db of opened) if (db.isOpen) db.close() // Windows cannot delete open files
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  const env = { ...process.env, CONTEXTFERRY_HOME: path.join(dir, 'home'), CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), CODEX_HOME: path.join(dir, 'codex') }
  delete env.CLAUDE_CODE_ENTRYPOINT
  Object.assign(process.env, env)
  return { dir, env, track: db => (opened.push(db), db) }
}

export function run(args, { env, input = '' }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { env })
    let stdout = '', stderr = ''
    child.stdout.on('data', d => (stdout += d))
    child.stderr.on('data', d => (stderr += d))
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
    child.stdin.end(input)
  })
}
