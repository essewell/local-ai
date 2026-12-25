---
version: 1
slug: "public-index-html"
primary_target: "public/index.html"
related_targets: []
---

Scope: the whole SpudDeck app (one page, client-routed views: Table/Run, Agents, Arena, Experiments, Bench, Sandbox, Replays). Mode: Operate.

Audience and job: one person at their second monitor (3440x1440 or 4K) in a dim gaming room, playing with local models. Jobs: pick an agent and watch it run, A/B two contenders and vote, set up capped multi-agent experiments, bench models on their card, inspect and undo sandbox edits, free the GPU for gaming in one click.

Constraints: 12 GB VRAM is the game; one model on the GPU at a time; light rendering (no continuous animation while idle, no WebGL); keyboard-complete; respects reduced motion; sound off by default; model output rendered as untrusted text; standard web controls (buttons, tabs, inputs, selects, tables).

## Direction contract

THESIS: Agents are playable cards and VRAM is mana. Every agent card carries its real VRAM cost (measured when benched, estimated otherwise) as mana pips, the 12 GB card is the mana pool, and a card you can't afford says so before it's cast. Refuses the category default: a grey chat column with a GPU stat panel bolted on.

OWN-WORLD: Warm card-black table #17130f with raised panels #1f1a14 / #28211a and hairlines #3a3127. Foil gold #d4a83a is mana, selection, and the one primary action. Sleeve teal #1d6b73 / #2e8790 / #7cc0c6 is context, live state, and focus. Bone #ece6d8 is text. Desk grey #8c8577 is VRAM other apps hold. Danger #b8322a / #ec8076 is reserved for spill, OOM, and errors. Grenze (display: card names, headings), Archivo (body and controls, tabular numerals), JetBrains Mono (model tags, paths, tool calls, numbers in data). Cards: 12px radius, double inner rule, cost row of pips, procedurally drawn card art, a one-line flavor rule, a footer with context and GPU state.

STORY: He sees immediately what's on the GPU, how full the mana pool is, and which cards he can afford. He casts a card with a prompt and watches the run stream with tool calls, speed, and context fill. He queues an arena match or experiment and sees it waiting on deck. When he wants to game, he hits Free the GPU and watches the pool drain to the desktop's share.

FIRST VIEWPORT: Top bar: SpudDeck mark, section tabs, live model plus tok/s, and gold "Free the GPU". Main grid: the live run panel (agent header, Stop, streamed text, tool-call rows, facts column with context meter, speed, output, caps, tools) takes the large left cell. The right column holds the Mana pool (12 pips at 1 GB each, legend: desktop, weights, context, free), then On deck, alerts, and Replays. The hand of agent cards runs along the bottom; the active card is raised and gold-edged, and unaffordable cards show their cost in danger red. Primary action: cast the selected card from the prompt bar at the top of the run panel.

FORM: Collectible trading-card game (position 1 on my ordered list, IMPECCABLE'S PICK; chosen over the assigned Barn Night). seed:027701ef6f4094d5. Signature move: the mana pool and mana-cost pips, driven by live VRAM; pips fill gold as weights load, teal as context grows, and drain on free. Motion grammar: cards lift on hover and focus, a cast card slides up, pips fill left to right with an exponential ease-out; everything still under reduced motion.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
