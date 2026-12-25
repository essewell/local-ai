# SpudDeck

Chat with an AI that runs on your own computer. Each character is a card, and your computer's memory is the mana they're played with.

![The Table: pick a card, type something, watch the answer appear](docs/table.png)

With a model that runs on your computer, what you type stays on it. See the [privacy note](PRIVACY.md).

## Where it's at

SpudDeck is early. It works best on a Windows PC with an NVIDIA graphics card with 12 GB of memory. Without one it runs on the processor, which is slower and needs at least 8 GB of memory. Mac isn't packaged yet.

## Install on Windows

1. Download `SpudDeck-Setup` from the [Releases page](https://github.com/essewell/local-ai/releases) and open it. (No release yet? See [For developers](#for-developers).)
2. Windows may say **"Windows protected your PC"**. Click **More info**, then **Run anyway**. [Why that happens](docs/INSTALL.md).
3. Follow the setup screen. It checks your computer, helps you get Ollama (the free program that runs the models), downloads a [Gemma](https://ai.google.dev/gemma) model that fits, and deals your first cards.

The model is a 4 to 7 GB download, and Ollama about 2 GB more if you don't have it.

## What's in it

Eight cards are dealt to start: a critic, a poet, a teacher, a quiz host, a file reader and more. Make your own too.

| View | What it does |
|---|---|
| **Table** | Pick a card, type, and watch the answer appear. Reply to keep talking, and tell it what to remember about you. |
| **Page Maker** | Say what you want and get a little web page or game, then ask for changes. It runs locked in a box. |
| **Agents** | Make your own cards: name, personality, model and the tools they may use. |
| **Arena** | Give two cards the same task and vote for the better answer. |
| **Experiments** | Let cards debate, play tic-tac-toe or write a story together. |
| **Bench** | Measure how much memory and speed each model takes on your computer. |
| **Sandbox** | The one folder cards can read and write, with history and undo. Add your own text files for The Archivist to read. |
| **Replays** | Watch earlier answers again. |

**Free the GPU**, top right, stops everything and unloads the models, for when you want your graphics card back.

## If you get stuck

That's a bug. [Tell us what happened](https://github.com/essewell/local-ai/issues/new/choose). The page is public, so leave out anything private.

## Safety

- The app listens on **your computer only** (127.0.0.1) and refuses requests from web pages you visit.
- Cards can only touch the `workspace` folder. They have **no way to run programs or reach the internet**.
- What a model writes is shown as plain text and never run. The one exception is Page Maker, whose pages run in a sandboxed frame that can't reach the app or your files, with web requests blocked.

## For developers

There are no dependencies and no build step.

With Node 24.4 or newer: `npm start`, then open <http://127.0.0.1:4870>. The desktop app and its installer:

```powershell
cd desktop; npm install; node node_modules/electron/install.js; npm run dist
```

```powershell
npm test          # node --test against a fake Ollama; no graphics card needed
npm run dev:fake  # the app with fake models and a fake 12 GB card, port 4871
```

`src/` is the server, `public/` is the UI (Preact + htm in one vendored file) and `test/` holds the tests and the fake Ollama. Every tunable lives in `src/config.js`.

| Setting | Default |
|---|---|
| `SPUDDECK_PORT` | `4870` |
| `SPUDDECK_OLLAMA_URL` | `http://127.0.0.1:11434` |
| `SPUDDECK_DATA_DIR` | `./data` (SQLite database) |
| `SPUDDECK_WORKSPACE` | `./workspace` (the sandbox) |
| `SPUDDECK_NVIDIA_SMI` | `nvidia-smi` |

The app was first called local-ai. The old `LOCAL_AI_*` settings and an existing `local-ai.db` keep working.

### How it fits models into memory

One queue runs one model at a time. Before each load it estimates weights, context cache and overhead against the graphics card's memory (or system memory when there is no usable card), and uses measured numbers once a model has been benched. It talks to Ollama's native API with `num_ctx` set on every call.

### Measured on an RTX 4070 SUPER (12 GB), Ollama 0.40.14

| Model | Context | VRAM | Gen tok/s |
|---|---|---|---|
| gemma4:12b-it-qat | 8K / 16K / 32K / 64K | 7.1 / 7.4 / 7.2 / 7.2 GB | 45.6 / 42.5 / 45.5 / 50.9 |
| qwen3:8b | 4K / 8K / 16K / 32K | 5.2 / 5.9 / 6.9 / 9.2 GB | 72.9 / 69.1 / 74.7 / 75.4 |
| gemma3:4b | 4K / 8K | 2.7 / 2.8 GB | 121.7 / 65.7 |

A fast desktop card says nothing about a laptop without one.

## Licence

[Apache-2.0](LICENSE). Bundled fonts and libraries are listed in [third-party notices](THIRD_PARTY_NOTICES.md).
