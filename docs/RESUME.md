# Build notes (for whoever picks this up)

Brief: turn the prototype into a fun, easy app non-technical people can install from GitHub. Windows first. No Store, no
Developer Mode. Draft PRs only; merging and releases need Emmett's yes. Leave OpenClaw and Hermes alone. Use the Impeccable
skill for UI. Plan: Notion page "local-ai public release: build plan".

## Stacked branches (each builds on the one above)

| Branch | PR | State |
|---|---|---|
| step0-public-ready | #1 | done earlier |
| step2-desktop | #3 | done, CI green (builds and launches the installed app) |
| step3-setup | #4 | done: `src/setup.js`, `public/js/views/setup.js`; real run at 56 tok/s on the 4070 SUPER |
| step4-chat | #5 | done: reply threads, `src/memory.js`, options drawer |
| step5-pagemaker | #6 | done: `src/pages.js`, `public/js/views/pages.js` |
| step6-agents | #7 | done: 3 cards, 2 tools, add a file, tic-tac-toe retry, median bench |

Left for Emmett: review and merge #1, then #3 to #7 in order; publish a release (the CI builds the installer as an artifact,
there is no release job); try it on the 8 GB laptop.

## Working on it

- `npm test` (fake Ollama). `npm run dev:fake` for UI work.
- `cd desktop; npm install; node node_modules/electron/install.js; npm run dist; npm run shot [script.mjs]`
- Models already on this PC: gemma4:12b-it-qat, gemma4:e2b (older tag), gemma3:4b, qwen3.5 small ones. Check free RAM first.
- Setup UI without models: `$env:FAKE_BLANK=1; npm run dev:fake`.
