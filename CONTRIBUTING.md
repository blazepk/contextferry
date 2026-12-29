# Contributing

Plain JavaScript, no build step.

```sh
npm install
npm test
npx playwright install chromium   # once, for the extension test
npm run test:extension
```

Tests use temporary folders and never touch your real history or settings. To try commands by hand, set `CONTEXTFERRY_HOME` to a scratch folder.

## Good first contributions

- **A website broke or is missing.** Selectors are all in `extension/sites.js`. For a new site, also add it to `extension/manifest.json` and to `APPS` in `src/serve.js`, with a stand-in page in `test/browser/extension.test.js`.
- **Another app's history.** Add a reader to `src/import.js` that yields `{ app, session, role, text, project, ts }`.
- **Better recall.** The rules are in `src/recall.js`. Include a test for something that should match and something that should not.

## Rules that protect users

- No network requests except to this computer.
- A hook must never block or break the app it runs in.
- Redact before storing.
- On websites, add text only after a click.
- Never commit real conversations, including in tests and issues.
