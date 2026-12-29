// Everything that depends on a website's markup lives here. When a site changes, fix it here.
// Selectors are tried in order, newest layouts included, because sites roll out changes gradually.
globalThis.SITES = {
  'chatgpt.com': {
    app: 'chatgpt',
    session: /\/c\/([\w-]+)/,
    composer: ['#prompt-textarea', 'div[contenteditable="true"][role="textbox"]', 'form textarea'],
    messages: [
      { selector: '[data-message-author-role]', role: el => el.dataset.messageAuthorRole },
      { selector: '[data-chatgpt-search-unit-key]', role: el => el.dataset.chatgptSearchUnitKey.match(/(user|assistant)$/)?.[1] },
      { selector: '[data-message-role]', role: el => el.dataset.messageRole },
    ],
  },
  'claude.ai': {
    app: 'claude.ai',
    session: /\/chat\/([\w-]+)/,
    composer: ['div[contenteditable="true"][role="textbox"]', 'div[contenteditable="true"]'],
    messages: [
      {
        selector: '[data-testid="user-message"], [data-testid="assistant-message"], [data-cds="AssistantMessage"], [data-is-streaming]',
        role: el => (el.dataset.testid === 'user-message' ? 'user' : 'assistant'),
      },
    ],
  },
}
