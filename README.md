# local-ai

A local agent lab for one 12 GB GPU. Agents are cards, VRAM is mana, and 12 GB is the hand limit.

It's for fun and experiments, not real work: make agents with personalities, watch them stream on your own card, pit two of them against each other, run little games between them, bench your models, and free the card for gaming in one click. It talks to [Ollama](https://ollama.com) directly and stands apart from any other local AI tools on the machine.

![The Table: cast an agent and watch it stream](docs/table.png)

## Start

You need **Node.js 24.4+** and **Ollama** running locally with at least one chat model pulled.

```powershell
npm start
```

Then open http://127.0.0.1:4870. There's nothing to install: no dependencies and no build step. On first launch it deals five starter agents onto whichever models you have installed.

To try the UI without a GPU or Ollama, run `npm run dev:fake`. That's the same app on port 4871, wired to a fake Ollama and a fake 12 GB card. It reads `LOCAL_AI_PORT` (default 4871), `LOCAL_AI_DATA_DIR` (default `%TEMP%\local-ai-demo`) and `FAKE_TOKEN_MS` (milliseconds per fake token, default 45).

## What's in it

| View | What it does |
|---|---|
| **Table** | Cast an agent with a prompt and watch it stream: tokens, thinking, tool calls with diffs, tok/s, context fill, load and spill. Stop it any time. The mana pool shows the live VRAM budget (desktop, weights, context, free). |
| **Agents** | The deck builder: name, personality, model, context size, tools and temperature. A live fit check shows the cost in mana pips before you save. The art is generated, and you can reroll it. |
| **Arena** | Same task, two cards, run one after the other on the one GPU. You vote A, B or tie, and standings track points by agent and by model. |
| **Experiments** | Debate, tic-tac-toe (the server referees) and co-writing, each with turn and token caps. Co-written stories are saved into the sandbox. |
| **Bench** | Loads each model at several context sizes and measures real VRAM, spill and speed. Results are kept as history and replace the estimates in every fit check. |
| **Sandbox** | The one folder agents can touch: file tree, viewer, per-write history, line diffs, and undo. |
| **Replays** | The latest 100 runs, each replayed at its original pace. |

**Free the GPU**, top right, pauses the queue, stops whatever is running and unloads every model Ollama holds. On an RTX 4070 SUPER it took 0.5 s to give back 3.8 GB (qwen3.5:4b), and 8.0 GB with gemma4:12b loaded at 16K. Resume when you're done gaming.

![Tic-tac-toe between two agents, refereed by the server](docs/experiments.png)

![Bench: real VRAM against context size](docs/bench.png)

## How it handles 12 GB

- **One GPU queue, one loaded model.** Runs, arena sides, experiment turns and bench cells all wait their turn, and before each load the queue unloads whatever else Ollama has loaded.
- **Fit check before every load.** Need = weights + KV cache + runtime overhead, against total − desktop use − a safety margin. The KV estimate is per layer and knows about sliding-window layers (Gemma) and layers without attention (SSM hybrids). Once a model is benched, measured numbers replace the estimate (with interpolation between sizes).
- **Spill warnings.** A cast that won't fit is stopped with the numbers and a "Cast anyway" option. If a load spills to CPU regardless, you get a warning.
- **Native Ollama API** (`/api/chat`, `/api/ps`, `/api/show`), with `num_ctx` set explicitly on every call.

## Measured on an RTX 4070 SUPER (12 GB)

These numbers are from the Bench, Ollama 0.40.14. Each cell warms the model up before timing it.

| Model | Context | VRAM | Gen tok/s |
|---|---|---|---|
| gemma4:12b-it-qat | 8K / 16K / 32K / 64K | 7.1 / 7.4 / 7.2 / 7.2 GB | 45.6 / 42.5 / 45.5 / 50.9 |
| qwen3:8b | 4K / 8K / 16K / 32K | 5.2 / 5.9 / 6.9 / 9.2 GB | 72.9 / 69.1 / 74.7 / 75.4 |
| gemma3:4b | 4K / 8K | 2.7 / 2.8 GB | 121.7 / 65.7 |
| qwen3.5:4b (agent run) | 4K | 3.8 GB | 93.0 |

Load time depends far more on free RAM and disk than on the GPU: cold loads took 11–220 s while the PC was low on free RAM, and warm reloads took about 6–15 s. qwen3:30b-a3b (18 GB) doesn't fit, and the fit check says so: it would spill about 11 GB.

## Safety

- The server binds to **127.0.0.1 only**. It rejects other Host headers (DNS rebinding), cross-site requests (Origin and Sec-Fetch-Site checks) and non-JSON POSTs. The CSP allows no inline scripts and no forms.
- **The sandbox boundary is enforced in code.** It refuses `..`, absolute paths, drive letters, UNC and `\\?\` paths, alternate data streams, reserved Windows names, symlinks and junctions (including dangling ones), and Windows shell file types (`.url`, `.lnk`, `desktop.ini`, …). Files are text-only and size-capped, and every write is versioned and can be undone.
- There's **no shell tool and no network tool**. The tools are list/read/write/append inside the workspace, plus dice.
- **Model output is untrusted.** It's always rendered as text, and tool-call arguments are validated before anything runs.
- Failures are named and recoverable. Covered cases: Ollama down, model missing, out of memory, a stream cut mid-run, malformed tool JSON, a model without tool support, a model that thinks until the cap, and the app closing mid-run (the run is marked interrupted on the next start).

## Configuration

| Env var | Default |
|---|---|
| `LOCAL_AI_PORT` | `4870` |
| `LOCAL_AI_OLLAMA_URL` | `http://127.0.0.1:11434` |
| `LOCAL_AI_DATA_DIR` | `./data` (SQLite database) |
| `LOCAL_AI_WORKSPACE` | `./workspace` (the sandbox) |
| `LOCAL_AI_NVIDIA_SMI` | `nvidia-smi` |

Every other tunable (timeouts, caps, the safety margin, bench sizes) lives in `src/config.js`.

## Development

```powershell
npm test          # node --test, against a fake Ollama server; no GPU needed
npm run dev:fake  # the real app against fake models and a fake 12 GB card, port 4871
```

The layout is `src/` for the server (one module per concern), `public/` for the UI (Preact + htm vendored as one file, no build step), and `test/` for the tests and the fake Ollama.

## Not built yet

- A llama.cpp backend (for MoE models like Qwen3.6 35B-A3B with CPU offload).

Sound is a few synthesised clicks (cast, free the GPU). It's off until you turn it on with the speaker button.
