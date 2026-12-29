// The only part that talks to the local bridge. Web pages never see the pairing code.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })

async function send(path, body) {
  const { code, capture = true } = await chrome.storage.local.get(['code', 'capture'])
  const port = code?.match(/^(\d{4,5})\.[\w-]+$/)?.[1]
  if (!port) return { error: 'unpaired' }
  if (path === '/capture' && !capture) return { stored: false }
  try {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${code}`, 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    })
    if (response.status === 403) return { error: 'unpaired' }
    return response.ok ? await response.json() : { error: 'failed' }
  } catch {
    return { error: 'offline' }
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !['/status', '/recall', '/capture'].includes(message?.path)) return
  send(message.path, message.body).then(reply)
  return true
})
