# contextferry

Start a conversation in one AI app and continue it in another. contextferry keeps one searchable memory of your AI chats **on your own computer**, and brings back the relevant parts when you return to a topic somewhere else.

> You discuss a transformer design in Codex. The next day you ask Claude Code, "How many attention heads did we choose?" The earlier exchange is added to your prompt, so it can answer.

Status: early (0.1). See [what has been tested](#what-has-been-tested).

## Supported apps

| App | Saves chats | Brings context back |
| --- | --- | --- |
| Claude Code | automatic (hooks) | automatic |
| Codex | automatic (hooks) | automatic |
| ChatGPT and Claude in Chrome | automatic (extension) | one click |
| Claude Desktop, Cursor and other MCP apps | when the model saves something | when the model searches |
| ChatGPT and Claude history | import of an official data export | through any of the above |

## Install

You need [Node.js](https://nodejs.org) 22.13 or newer.

```sh
git clone https://github.com/blazepk/contextferry.git
cd contextferry
npm install
npm link
```

**Claude Code and Codex**

```sh
contextferry import claude-code        # optional: load the history you already have
contextferry setup claude-code         # add --dry-run to see the change first
contextferry setup codex               # then approve the hooks with /hooks in Codex
```

**ChatGPT and Claude in Chrome**

1. Run `contextferry serve` and keep it open. It prints a pairing code.
2. Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick the `extension` folder.
3. Click the contextferry icon and paste the code.

**Claude Desktop and other MCP apps**

```json
{ "mcpServers": { "contextferry": { "command": "node", "args": ["/full/path/to/contextferry/src/cli.js", "mcp"] } } }
```

**Existing ChatGPT or Claude chats:** request a data export in the app's settings, then run `contextferry import path/to/conversations.json`.

Run `contextferry --help` for searching, deleting and ignoring folders.

## Privacy

- Everything is stored in one SQLite file in `~/.contextferry`. There is no account, server or telemetry. The file is not encrypted, so protect it as you would your browser history.
- **Recalled excerpts are sent to the app you are using.** A Codex conversation can reach Anthropic through Claude Code, and the other way round. That is the purpose of the tool, so exclude sensitive work with `contextferry ignore <folder>`.
- Common formats of keys, tokens and passwords are removed before saving. This cannot catch every secret.
- On websites nothing is added until you click. ChatGPT temporary chats are not saved.
- The bridge accepts connections only from this computer, from a browser extension that has your pairing code.

## How it works

1. **Save.** Each question and its final answer are stored. Tool output, scripted runs and text inserted by apps are left out.
2. **Match.** Words from your prompt are weighted by how rare they are in your history. An exchange is recalled only if enough of them occur close together. At most three are added, and each only once per conversation.
3. **Add.** The excerpts are labelled as background from earlier conversations, not as instructions.

If anything fails, your prompt goes through unchanged and the error is written to `~/.contextferry/errors.log`.

`contextferry embed` adds search by meaning through a local [Ollama](https://ollama.com) model (`ollama pull nomic-embed-text`). Only explicit search uses it. In trials, similarity scores could not separate related prompts from unrelated ones well enough to add context without being asked.

## Limits

- Automatic recall matches words, so it misses a topic you describe in different words.
- The extension depends on the page structure of ChatGPT and Claude, which changes often. It tells you when it cannot read a chat.
- There is no sync between computers. Do not put the database in a synced folder.
- Grok and Gemini are not supported yet.

## What has been tested

- Automated tests on Windows with Node 22 and 24. They cover storage, recall, import, setup, MCP and the bridge.
- The extension in Chromium against stand-in pages, not yet in signed-in ChatGPT or Claude.
- The hooks in a real Claude Code session. The Codex hook has been run only with sample input.
- Export import with sample files, not yet with a real export.

## Similar projects

If you only move between coding agents, these are more mature: [claude-mem](https://github.com/thedotmack/claude-mem), [deja-vu](https://github.com/vshulcz/deja-vu) and [ai-memory](https://github.com/akitaonrails/ai-memory). contextferry focuses on joining **web chats and coding agents** in one local memory.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Licensed under [MIT](LICENSE).
