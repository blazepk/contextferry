// Saves finished exchanges, and offers earlier context while the user types.
// Nothing is added to a message until the user clicks.
(() => {
  const site = SITES[location.hostname]
  const tab = crypto.randomUUID()
  const added = new Set()
  let offered
  let lastDraft = ''
  let pending = { text: '', since: 0 }
  let savedText = ''

  const session = () => location.pathname.match(site.session)?.[1]
  const call = (path, body) => chrome.runtime.sendMessage({ path, body }).catch(() => ({ error: 'offline' }))
  const composer = () => site.composer.map(s => document.querySelector(s)).find(Boolean)
  const draftOf = box => (box.value ?? box.innerText).trim()

  function messages() {
    for (const { selector, role } of site.messages) {
      const found = [...document.querySelectorAll(selector)].filter(el => !el.parentElement.closest(selector))
      if (found.length) return found.map(el => ({ role: role(el), text: el.innerText.trim(), streaming: Boolean(el.closest('[data-is-streaming="true"]') || el.querySelector('[data-is-streaming="true"]')) }))
    }
    return []
  }

  // --- the small panel in the corner ---
  const host = document.createElement('div')
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = `<style>
    :host { all: initial }
    section { position: fixed; right: 16px; bottom: 96px; z-index: 2147483647; width: 280px; box-sizing: border-box; padding: 12px;
      font: 13px/1.4 system-ui, sans-serif; color: CanvasText; background: Canvas; color-scheme: light dark;
      border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); border-radius: 10px; box-shadow: 0 4px 16px #0003 }
    section[hidden] { display: none }
    p { margin: 0 0 8px } ul { margin: 0 0 10px; padding: 0; list-style: none } li { margin: 0 0 6px; overflow-wrap: anywhere }
    button { font: inherit; padding: 6px 12px; min-height: 28px; border-radius: 6px; cursor: pointer; color: inherit; background: none; border: 1px solid }
    #add { color: Canvas; background: CanvasText }
  </style><section hidden role="region" aria-label="contextferry"><p role="status"></p><ul></ul><button id="add">Add to message</button> <button id="close">Dismiss</button></section>`
  const panel = root.querySelector('section')
  const addButton = root.querySelector('#add')
  document.documentElement.append(host)

  function show(text, sources = []) {
    root.querySelector('p').textContent = text
    root.querySelector('ul').replaceChildren(...sources.map(s => {
      const li = document.createElement('li')
      li.textContent = `${s.app}, ${new Date(s.ts).toLocaleDateString()}: ${s.title}`
      return li
    }))
    addButton.hidden = !sources.length
    panel.hidden = false
  }

  function insert(box, text) {
    box.focus()
    if ('value' in box) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(box, `${box.value}${text}`) // frameworks only notice the native setter
      box.dispatchEvent(new Event('input', { bubbles: true }))
    } else {
      getSelection().selectAllChildren(box)
      getSelection().collapseToEnd()
      document.execCommand('insertText', false, text)
    }
    return draftOf(box).includes('<contextferry>')
  }

  addButton.addEventListener('click', () => {
    const box = composer()
    if (!box || !offered) return
    if (insert(box, `\n\n${offered.context}`)) {
      offered.sources.forEach(s => added.add(s.id))
      lastDraft = draftOf(box)
      panel.hidden = true
    } else show('Could not add the text. This site may have changed.')
  })
  root.querySelector('#close').addEventListener('click', () => {
    offered?.sources.forEach(s => added.add(s.id))
    panel.hidden = true
  })

  // --- recall while typing ---
  let timer
  document.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(suggest, 700)
  }, true)

  async function suggest() {
    const box = composer()
    const draft = box ? draftOf(box) : ''
    if (draft === lastDraft) return
    lastDraft = draft
    if (draft.length < 8 || draft.includes('<contextferry>')) { panel.hidden = true; return }
    const result = await call('/recall', { app: site.app, session: session() ?? tab, draft })
    if (draft !== lastDraft) return // the user kept typing
    const fresh = result?.sources?.some(s => !added.has(s.id))
    if (!fresh) { panel.hidden = true; return }
    offered = result
    show('You discussed this before. Adding it shares these excerpts with this site.', result.sources)
  }

  // --- capture ---
  let unreadable = 0
  async function capture() {
    const id = session() // temporary chats have none, and are never saved
    if (!id || document.hidden) return
    const all = messages()
    if (!all.length) {
      if (++unreadable === 10) show('contextferry cannot read this chat, so it is not being saved. The site may have changed.')
      return
    }
    unreadable = 0
    const answer = all.at(-1)
    const question = all.at(-2)
    if (answer.role !== 'assistant' || question?.role !== 'user' || answer.streaming || !answer.text) return
    const text = `${id}\n${question.text}\n${answer.text}`
    if (text !== pending.text) { pending = { text, since: Date.now() }; return }
    if (text === savedText || Date.now() - pending.since < 4000) return // still being written
    const result = await call('/capture', { app: site.app, session: id, question: question.text, answer: answer.text })
    if (!result?.error) savedText = text
  }
  setInterval(capture, 2000)
})()
