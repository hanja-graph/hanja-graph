# Hanja Graph

A flash card program and dictionary for East Asian vocabulary. Its core is
Korean: Hanja (Chinese character) word roots help you form associations
between related words. Japanese, Chinese, and Vietnamese word lists can be
enabled on the Settings page.

For more information on the intent and design of this project, please see the
[design](design/README.md) section.

[Known issues](known-issues.md) lists the known bugs and planned features.

A production version of the app is deployed
[here](https://hanja-graph.github.io/hanja-graph/index.html).

## Instructions

### Developing

First, install [node.js](https://nodejs.org/en/download/) (the repo pins Node
24 via `.nvmrc`; `nvm use` switches to it). Then:

```bash
# Once — installs the exact pinned versions
npm ci
# Whenever you want to develop
npm run dev
```

The dev server serves the app over HTTPS at
**https://localhost:3000/index.html** (a local certificate is generated
automatically; accept the self-signed cert warning in your browser).

### Testing

```bash
npm test              # Vitest unit tests
npm run typecheck     # TypeScript check
npm run build         # tsc + production bundle into dist/
```

All three must pass before committing.

### Local production preview

```bash
npm run build
./test-server.py
```

Then open **https://localhost:3001/index.html** — this serves the built
bundle with the same headers (Cross-Origin-Embedder-Policy /
Cross-Origin-Opener-Policy) the app needs, so it predicts what the deployed
site will behave like.

## References

See the [About page](https://hanja-graph.github.io/hanja-graph/index.html/#/about)
for a complete list of credits and data sources.