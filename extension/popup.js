const code = document.querySelector('#code')
const capture = document.querySelector('#capture')
const status = document.querySelector('[role=status]')

async function check() {
  const result = await chrome.runtime.sendMessage({ path: '/status' })
  status.textContent = result.ok ? 'Connected.' : {
    unpaired: 'Not paired. Run "contextferry serve" and paste the code it prints.',
    offline: 'Not running. Start it with "contextferry serve".',
  }[result.error] ?? 'Something went wrong.'
}

chrome.storage.local.get(['code', 'capture']).then(saved => {
  code.value = saved.code ?? ''
  capture.checked = saved.capture ?? true
  check()
})
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault()
  await chrome.storage.local.set({ code: code.value.trim(), capture: capture.checked })
  check()
})
