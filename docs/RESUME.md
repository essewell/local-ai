# Build notes (for whoever picks this up)

Brief: turn the prototype into a fun, easy app non-technical people can install from GitHub. Windows first. No Store, no
Developer Mode. Draft PRs only; merging and releases need Emmett's yes. Leave OpenClaw and Hermes alone. Use the Impeccable
skill for UI. Plan: Notion page "local-ai public release: build plan".

## Stacked branches (each builds on the one above)

| Branch | PR | State |
|---|---|---|
| step0-public-ready | #1 | done earlier |
| step2-desktop | | Electron shell + installer |
| step3-setup | | first-run setup, hardware, model pick |
| step4-chat | | reply + memory, plain words |
| step5-pagemaker | | page maker |
| step6-agents | | more cards and tools, games and bench fixes |

## Working on it

- `npm test` (fake Ollama). `npm run dev:fake` for UI work.
- `cd desktop; npm install; node node_modules/electron/install.js; npm run dist; npm run shot [script.mjs]`
- Models already on this PC: gemma4:12b-it-qat, gemma4:e2b (older tag), gemma3:4b, qwen3.5 small ones. Check free RAM first.
