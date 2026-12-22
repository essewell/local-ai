# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

A zero-dependency Node 24 server (node:http, node:sqlite, node --test) plus a browser UI in Preact + htm, vendored as one ES-module file. No npm install, no build step, one start command. Why: component structure for a dense, live UI without a toolchain to maintain.

## Users

One person on their own Windows gaming PC with a 12 GB card (built and measured on an RTX 4070 SUPER). They leave the app open on a second monitor (ultrawide or 4K) and poke at local models for fun: making agents with personalities, pitting models against each other, and watching what their own card can do.

## Product Purpose

A local agent lab, for fun and experiments only and never for real workflows. Success: they run one command, pick an agent, watch it do something entertaining on their own GPU, run an arena match, and frees the card for gaming in one click.

## Positioning

The 12 GB VRAM ceiling is the game board, not a footnote. Every load passes a fit check against a live VRAM budget (weights, context, desktop use, free), one model runs at a time through one GPU queue, and spills to CPU are flagged before they happen. Generic chat front-ends hide the hardware; this one makes the card the protagonist.

## Operating Context

- Runs beside games and other heavy apps on the same PC; free RAM is often low, so cold model loads can be slow.
- Talks to Ollama directly on 127.0.0.1:11434 through the native /api (not /v1), with num_ctx set explicitly on every call.
- Stands alone: it never reads or changes the config of other local AI tools on the machine.
- Sessions are short and playful; the app may stay open for hours, idle.

## Capabilities and Constraints

- Agent roster (name, personality, model, context size, tools, generated avatar); live run view with streaming, tool calls, tokens/sec, context fill, stop, and replay; Arena (A/B, run one after the other, vote, running score); Experiments (debate, small game, co-write, with turn and token caps); Model bench (measured speed and VRAM at several context sizes, kept as history); Sandbox (one workspace folder, diffs, undo).
- Hard limits: 12 GB VRAM, one loaded model by default. Server binds 127.0.0.1 only. The workspace boundary is enforced in code. No shell tool and no network tool by default. Model output is untrusted when rendered.
- Out of scope: email, calendars, chat apps, work repos, trading, paid model APIs.
- Optional later: a llama.cpp backend for Qwen3.6 35B-A3B with CPU offload (not built).

## Brand Commitments

- Name: local-ai (working name).
- A toy lab you want to leave open, not an admin template. Sound only if it's off by default.
- Rendering must stay light so the UI never competes with the model for the GPU.

## Evidence on Hand

- Measured numbers come only from real runs on this machine (bench history). Published figures for a model (for example gemma4:12b-it-qat's VRAM at 64K on another card) are estimates until benched here.
- No testimonials, users, or benchmarks beyond the owner's own runs. Shipped agents and their sample outputs are authored demo content.

## Product Principles

1. The GPU is the main character: make VRAM, load state, and speed visible and honest.
2. Fail loudly and kindly: Ollama down, model missing, OOM, cut streams, and bad tool JSON all say what happened and what to do.
3. Play over productivity: caps, ceilings, and the "free the GPU" button keep it safe to mess around.
4. Local and contained: 127.0.0.1, one workspace folder, nothing leaves the machine.

## Accessibility & Inclusion

Full keyboard operation; respects prefers-reduced-motion; legible on ultrawide (3440x1440) and 4K screens (no tiny fixed-pixel type).
