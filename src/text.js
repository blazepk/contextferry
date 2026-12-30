// Pure text helpers: cleaning, secret redaction, search terms, excerpts.

const INJECTED_TAGS = 'contextferry|browser_instruction|system-reminder|private|ide_selection|ide_opened_file|environment_context|user_instructions'
const INJECTED = new RegExp(`<(${INJECTED_TAGS})\\b[^>]*>[\\s\\S]*?</\\1>`, 'gi')
// Messages an app writes in the user's name, such as slash-command records.
const SYNTHETIC = /^<(task-notification|command-name|command-message|command-args|local-command|bash-input|bash-stdout|turn_aborted|teammate-message|subagent_notification|agent-message)|^\[(external_agent_tool_result\]|SYSTEM NOTIFICATION\b)|^This session is being continued from a previous conversation that ran out of context/i
const IDE_REQUEST = /^# Context from my IDE setup:[\s\S]*?^## My request for Codex:\s*/m

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|rk|pk)[-_](?:[A-Za-z0-9]+[-_])*[A-Za-z0-9]{16,}\b/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|npm_[A-Za-z0-9]{30,})/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[\w-]{30,}/g,
  /\bxox[a-z]-[\w-]{10,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g,
]
const URL_LOGIN = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi
const ASSIGNED = /\b((?:[\w-]*[_-])?(?:password|passwd|secret|token|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*)(["']?)[^\s"',;]{6,}\2/gi

export function redact(text) {
  for (const pattern of SECRETS) text = text.replace(pattern, '[redacted]')
  return text.replace(URL_LOGIN, '$1:[redacted]@').replace(ASSIGNED, '$1[redacted]')
}

/** Returns the storable form of a message, or '' when there is nothing worth keeping. */
export function clean(raw) {
  if (typeof raw !== 'string') return ''
  const text = raw.replace(IDE_REQUEST, '').replace(INJECTED, '').trim()
  if (!text || SYNTHETIC.test(text)) return ''
  return redact(text).slice(0, 40_000)
}

const STOP = new Set(`a about above actually after again all also am an and any are as ask asked at be because been before being below
but by can chat continue continued continuing conversation could did discuss discussed discussing discussion do does doing done dont
down each earlier even few for from further get give go going good got had has have having he help her here hers him his how i if
im in into is it its ive just keep know last left let lets like look make many may me might more most much my need new no nor not now
of off ok okay on once one only or other our out over own please previous question really resume right same say see session she should show
so some still such sure talked talking tell than thanks that thats the their them then there these they thing things think this those through time to
too under until up us use used using very want was way we well were what whats when where which while who why will with work would
yes yesterday yet you your
answer choose chose compare convert create decide decided describe difference explain review summarise summarize write`.split(/\s+/))

/** Distinct meaningful words, in order of appearance. */
export function terms(text, max = 16) {
  const words = text.toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{M}\p{N}_]{2,}/gu) ?? []
  return [...new Set(words)].filter(w => !STOP.has(w) && !/^\d{1,3}$/.test(w)).slice(0, max)
}

const CUE = /\b(continue|continuing|resume|pick(?:ing)? up|where (?:we|i) left|left off|last time|earlier|previous(?:ly)?|yesterday|we (?:were|talked|discussed|decided)|i was (?:discussing|talking|asking))\b/i
export const refersBack = text => CUE.test(text)

/** Matches a word and its close forms. Short words must match whole: "rest" is not "restart". */
function forms(word) {
  if (word.length > 5) return word.slice(0, Math.max(5, word.length - 3))
  return `${word.length > 3 ? word.replace(/s$/, '') : word}(?:s|es|d|ed|ing)?(?![\\p{L}\\p{N}_])`
}

/** Finds the stretch of text where the most (or the most valuable) words occur close together. */
export function passage(text, words, value = () => 1, size = 600) {
  const lower = text.toLowerCase()
  const hits = []
  for (const word of words) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${forms(word)}`, 'gu')
    for (const { index } of lower.matchAll(pattern)) hits.push({ index, word })
  }
  hits.sort((a, b) => a.index - b.index)
  const inside = new Map()
  let best = { score: 0, start: 0, words: [] }
  let score = 0
  let left = 0
  for (const hit of hits) {
    inside.set(hit.word, (inside.get(hit.word) ?? 0) + 1)
    if (inside.get(hit.word) === 1) score += value(hit.word)
    for (; hit.index - hits[left].index > size; left++) {
      const { word } = hits[left]
      inside.set(word, inside.get(word) - 1)
      if (!inside.get(word)) { inside.delete(word); score -= value(word) }
    }
    if (score > best.score) best = { score, start: hits[left].index, words: [...inside.keys()] }
  }
  return best
}

/** Cuts long text to `size`, around the passage that matches best. */
export function excerpt(text, words, size) {
  text = text.replace(/\s+/g, ' ').trim()
  if (text.length <= size) return text
  const start = Math.max(0, Math.min(passage(text, words, undefined, size - 80).start - 80, text.length - size))
  return (start ? '…' : '') + text.slice(start, start + size).trim() + (start + size < text.length ? '…' : '')
}
