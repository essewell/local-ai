---
name: SpudDeck
description: A local agent lab on one 12 GB GPU, played as a collectible card table where agents are cards and VRAM is mana.
colors:
  ground: "#17130f"
  surface-1: "#1f1a14"
  surface-2: "#28211a"
  surface-3: "#31291f"
  hairline: "#3a3127"
  hairline-strong: "#4c4032"
  foil-gold: "#d4a83a"
  foil-gold-hi: "#e6bf5c"
  foil-gold-deep: "#8a6d27"
  gold-ink: "#1a140c"
  gold-wash: "#2b2416"
  sleeve-teal: "#1d6b73"
  sleeve-teal-mid: "#2e8790"
  sleeve-teal-light: "#7cc0c6"
  teal-wash: "#14282a"
  bone: "#ece6d8"
  mute: "#a69d8d"
  dim: "#766d60"
  desk-grey: "#8c8577"
  danger: "#b8322a"
  danger-light: "#ec8076"
  danger-wash: "#2a1612"
typography:
  display:
    fontFamily: "Grenze, Georgia, serif"
    fontSize: "1.857rem"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "0.005em"
  headline:
    fontFamily: "Grenze, Georgia, serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.1
  title:
    fontFamily: "Grenze, Georgia, serif"
    fontSize: "1.143rem"
    fontWeight: 700
    lineHeight: 1.1
  body:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.45
  reading:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "1.071rem"
    fontWeight: 400
    lineHeight: 1.62
  label:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "0.929rem"
    fontWeight: 600
    lineHeight: 1
  data:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.857rem"
    fontWeight: 400
    lineHeight: 1.45
rounded:
  chip: "0.286rem"
  button: "0.429rem"
  art: "0.429rem"
  panel: "0.714rem"
  card: "0.857rem"
spacing:
  sp-1: "0.286rem"
  sp-2: "0.571rem"
  sp-3: "0.857rem"
  sp-4: "1.143rem"
  sp-5: "1.429rem"
  sp-6: "1.714rem"
  sp-8: "2.286rem"
components:
  button-primary:
    backgroundColor: "{colors.foil-gold}"
    textColor: "{colors.gold-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.button}"
    height: "2.43rem"
    padding: "0 1.143rem"
  button-primary-hover:
    backgroundColor: "{colors.foil-gold-hi}"
  button-default:
    backgroundColor: "transparent"
    textColor: "{colors.bone}"
    rounded: "{rounded.button}"
    height: "2.43rem"
    padding: "0 1.143rem"
  button-default-hover:
    backgroundColor: "{colors.surface-2}"
  button-stop:
    textColor: "{colors.danger-light}"
    rounded: "{rounded.button}"
  panel:
    backgroundColor: "{colors.surface-1}"
    rounded: "{rounded.panel}"
    padding: "1.143rem 1.429rem"
  card:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.bone}"
    rounded: "{rounded.card}"
    padding: "0.95rem"
  card-selected:
    backgroundColor: "{colors.surface-1}"
  chip:
    textColor: "{colors.mute}"
    rounded: "{rounded.chip}"
    padding: "0.2rem 0.55rem"
  input-prompt:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.bone}"
    rounded: "{rounded.button}"
    padding: "0.6rem 0.85rem"
  nav-tab:
    textColor: "{colors.mute}"
    padding: "0 1.143rem"
  nav-tab-active:
    textColor: "{colors.bone}"
---

# Design System: SpudDeck

## Overview

**Creative North Star: "The Foil Deck"**

SpudDeck is a card table. Agents are playable cards, and the 12 GB of VRAM is a mana pool that every card draws from. The ground is warm card-black felt, panels are raised sleeves of slightly lighter brown-black, and the only saturated things are foil gold (mana, selection, the one primary action) and sleeve teal (live state, context, focus). It is built to stay open on a second monitor in a dim room, so it is dark, low-glare, and quiet while idle.

Density is high but legible. One screen shows the live run, the pool, the queue, and the whole hand of cards at once, and type scales with the viewport (the root size is clamped between 13px and 26px) so ultrawide and 4K screens never get tiny fixed-pixel text. Data is honest: every number comes from a measurement or is marked as an estimate.

The system rejects the grey chat column with a GPU stat panel bolted on. Hardware is the protagonist, so VRAM appears as pips on the pool and on every card's cost row instead of as a bare percentage.

**Key Characteristics:**
- Warm brown-black surfaces, never neutral or blue-grey.
- Gold means mana and the one primary action; teal means live and focus; red means spill or error.
- Display serif for card names and headings, grotesque for controls, monospace for model tags and numbers in data.
- Depth from tonal layering plus soft warm-black shadows; cards carry a double inner rule.
- Everything is rem-based; motion is short, eased out, and fully off under reduced motion.
- No continuous animation while idle beyond small live-state pulses, no WebGL, no sound by default.

## Colors

A two-accent palette on warm black: gold for value, teal for liveness, with a reserved red.

### Primary
- **Foil Gold** (#d4a83a): mana pips, the selected card edge, the primary button, counts, links, and the typing cursor. Hover lifts to **Foil Gold Hi** (#e6bf5c). **Foil Gold Deep** (#8a6d27) is the border for gold-washed elements (avatars, gold chips, pip outlines). **Gold Wash** (#2b2416) is the tinted fill behind gold chips, the active replay row, and the draft card. **Gold Ink** (#1a140c) is the text on solid gold.

### Secondary
- **Sleeve Teal** (#1d6b73), **Mid** (#2e8790), **Light** (#7cc0c6): context (KV cache) segments and meters (mid), live and on-GPU state, tool-call icons and diff additions (light), and the focus ring (light). **Teal Wash** (#14282a) is the fill behind live chips and tool icons.

### Neutral
- **Card-Black Ground** (#17130f): page and input wells.
- **Sleeve Surface 1 / 2 / 3** (#1f1a14 / #28211a / #31291f): panels and cards, hover and nested rows, deepest nesting.
- **Hairline** (#3a3127) and **Hairline Strong** (#4c4032): dividers and control borders.
- **Bone** (#ece6d8): primary text. **Mute** (#a69d8d): secondary text and labels. **Dim** (#766d60): thinking text and the quietest annotations.
- **Desk Grey** (#8c8577): VRAM held by other apps. It never carries any other meaning.

### Danger (reserved)
- **Spill Red** (#b8322a), **Light** (#ec8076), **Wash** (#2a1612): VRAM spill, out-of-memory, unaffordable cost numbers, failed tool calls, and errors. Nothing decorative uses red.

### Named Rules
**The Mana Rule.** Gold fills a pip when weights load; teal fills it when context grows; desk grey marks what other apps hold. The same three colors mean the same three things everywhere VRAM appears.

**The One Gold Action Rule.** One solid gold button per surface (cast, save, start). Everything else is outline, quiet, or default.

**The Reserved Red Rule.** Red appears only for spill, OOM, unaffordable cost, and errors. If it is not a failure or an overdraw, it is not red.

## Typography

**Display Font:** Grenze (with Georgia, serif), self-hosted variable, weights 500-700.
**Body Font:** Archivo (with system-ui, sans-serif), self-hosted variable, tabular numerals on by default.
**Label/Mono Font:** JetBrains Mono (with ui-monospace), for model tags, paths, tool calls, and numbers in data.

**Character:** A slightly gothic card-name serif over a plain, sturdy grotesque. The serif names things (agents, panels, empty states); the grotesque does the work; mono marks machine facts.

### Hierarchy
- **Display** (700, 1.857rem, 1.05): page and editor titles, the empty-run invitation.
- **Headline** (700, 1.5rem, 1.1): panel headings (Mana pool, On deck, Replays).
- **Title** (700, 1.143rem-1.36rem, 1.05-1.1): card names (1.36rem), cast label, suggestion quotes.
- **Body** (400, 1rem, 1.45): controls and general UI. Secondary notes drop to 0.929rem or 0.857rem in Mute.
- **Reading** (400, 1.071rem, 1.62): streamed model output, capped near 72ch.
- **Label** (600, 0.929rem, 1): buttons, chips, fact names. Smallest text is 0.786rem for footers and keycaps.
- **Data** (mono, 0.857rem): model tags, tok/s, tool names, timers.

### Named Rules
**The Machine Voice Rule.** Anything the machine measured or named (model tag, path, tool call, tok/s) is monospace; anything a person reads is not.

**The Rem Only Rule.** Sizes are rem on a root that scales with the screen. Do not introduce fixed-pixel type.

## Layout

One page with client-routed views (Table, Agents, Arena, Experiments, Bench, Sandbox, Replays) under a fixed top bar (4rem) holding the mark, section tabs, live model with tok/s, and the gold "Free the GPU" action. Above 1100px wide and 640px tall the app is exactly one viewport tall and each view scrolls its own regions; below 1100px it collapses to a single scrolling column.

The Table view is a grid: a large run panel on the left (prompt bar on top, streamed output beside a fixed facts column), a 25rem right column (Mana pool, On deck, alerts, Replays), and the hand of cards along the bottom. On very wide screens (aspect 2:1 and 1600px up) the side and facts columns widen to 29rem and 20rem. Other views follow the same pattern of a main region plus a fixed-width side or editor panel.

Spacing is a 4px-grid scale (0.286rem steps up to 2.286rem); the page gutter and panel gap are 1.429rem. Panels hold 1.143rem by 1.429rem of padding.

## Elevation & Depth

Hybrid: tonal layering first, soft shadow second. Ground, then surface 1, then surface 2 and 3 read as stacked sleeves separated by hairlines. Shadows are warm-black with a vertical offset and a negative spread, so they sit under an object like a card on felt. There are no hard or colored-offset shadows.

### Shadow Vocabulary
- **Rest** (`0 0.143rem 0.429rem -0.143rem rgb(0 0 0 / 0.5)`): resting cards.
- **Lift** (`0 0.714rem 1.429rem -0.571rem rgb(0 0 0 / 0.65)`): hovered cards, toasts, dialogs.
- **Foil Glow** (`0 1.286rem 2.286rem -1rem rgb(212 168 58 / 0.4)`): the selected card and the draft card only.
- **Double Rule** (`inset 0 0 0 0.29rem surface-1, inset 0 0 0 calc(0.29rem + 1px) hairline`): the inner border line that makes a card a card; it turns gold-deep when selected and teal when the model is on the GPU.

### Named Rules
**The Lifted Hand Rule.** Cards rise on hover and focus (0.35rem), and the selected card rises further (1rem) with gold edge and glow. Elevation is a state, not decoration.

## Shapes

Softly rounded rectangles, never pills except status chips. Cards use 0.857rem, panels 0.714rem, buttons and inputs 0.429rem, card art 0.429rem, small chips and keycaps 0.286rem. Pips, dots, and avatars' medallions are circles. Status chips (`chip-state`) are fully rounded. Borders are 1px hairlines; dashed borders mean "not real yet" (draft card, empty hand, estimated or unpopulated pips, suggestion prompts).

Agent art is procedurally drawn SVG inside a bordered frame, so each card has a unique picture without image files.

## Components

### Buttons
- **Shape:** 0.429rem radius, 2.43rem tall (2rem small), 600-weight label.
- **Primary (gold):** solid Foil Gold with Gold Ink text; hover brightens to Foil Gold Hi. A gold-outline variant (gold text on gold wash) fills solid on hover.
- **Default:** transparent with a strong hairline; hover tints to surface 2 and brightens the border to Mute.
- **Stop / danger:** red outline with light-red text; the confirm-destructive form is solid light red.
- **Quiet and icon buttons:** no border, Mute text, surface 2 on hover; pressed icon buttons turn gold. Active press nudges down 1px.

### Cards (the hand and deck grids)
- Surface 1, 0.857rem radius, 0.95rem padding, double inner rule. Anatomy top to bottom: cost row (mana pips plus the GB number), card name in the display serif, model tag in mono, art, one-line flavor, footer with context and GPU state.
- **Selected:** gold border, gold-deep inner rule, raised 1rem, foil glow. **On GPU (not selected):** teal border and teal inner rule. **Unaffordable:** cost number in light red, overflow pips in light red, footer in danger. **Disabled:** 55% opacity with grayscale art. **Estimated cost:** slightly muted gold number; measured cost is full gold.
- The whole card is one button via a stretched pseudo-element; focus shows a 2px teal ring around the card.

### Mana Pool and Cost Pips
- The pool is a row of circles, 1 pip per GB (12 on this card), each filled left to right by overlapping segments: desktop grey, weights gold, context teal. A legend lists each with GB values and the free amount in teal; a footer shows queue state, busy percent, and temperature. Segments animate width with a 620ms exponential ease-out, staggered 28ms per pip.
- Card cost pips are 0.54rem: gold up to what the pool can pay, light red beyond.

### Inputs
- Dark well (ground) with a strong hairline, 0.429rem radius, Bone text, Mute placeholder. Hover brightens the border; focus turns the border teal-light with a 3px teal glow ring. Caret is gold.

### Navigation
- Top-bar tabs in Archivo 500, Mute by default, Bone on hover; the current tab is Bone with a 2px gold underline. Tab focus draws an inset teal ring. A skip link jumps to content.

### Chips and Status
- Small chips: 0.286rem radius, hairline border, 0.786rem text; "off" chips are dashed. State chips are fully rounded in teal (live), gold (loaded), danger, or quiet. A 0.57rem dot shows state: loaded is gold-deep, busy and live are teal and pulse.

### Run Stream and Tool Calls
- Model text is the Reading size in a 72ch column with a gold block cursor. Thinking is a collapsible in Dim italic with a left hairline. Tool calls are surface 2 rows with a teal icon tile, mono state on the right, and a danger-wash variant on failure; diffs sit below with teal additions and red deletions.

### Error and Alert Cards
- One anatomy for overcast warnings, errors, and alerts: a round red-tinted icon medallion beside a title in light red and a plain explanation with the next step, on Danger Wash with a dark red border. Banners, toasts, and dialogs reuse the same washes.

## Do's and Don'ts

### Do:
- **Do** show VRAM cost as pips on anything that can be loaded, and say a card is unaffordable before it is cast.
- **Do** keep text in Bone or Mute on the warm surfaces, with Dim only for the quietest annotations (thinking text).
- **Do** give every interactive element a visible 2px teal-light focus ring (outline offset 2px) and keep the whole app keyboard-operable.
- **Do** mark estimates as estimates and measurements as measurements; never show an estimated figure in the measured style.
- **Do** write error states in plain words with what happened and what to do next.
- **Do** size in rem and use the spacing and radius tokens; ease with `cubic-bezier(0.16, 1, 0.3, 1)` at 140 / 260 / 620ms.
- **Do** treat model output as untrusted text and render it as plain text.

### Don't:
- **Don't** use gold for anything but mana, selection, counts, links, and the single primary action.
- **Don't** use red for decoration, or desk grey for anything but VRAM held by other apps.
- **Don't** build a grey chat column with a stats panel attached; the hardware belongs inside the main interaction.
- **Don't** add continuous animation, WebGL, or autoplaying sound; the only idle motion is the small live-state pulses.
- **Don't** use hard offset shadows, gradients behind text, or pure black and pure white; surfaces are warm and shadows soft.
- **Don't** hardcode pixel font sizes or panel widths that fail on 3440px ultrawide or 4K screens.
- **Don't** let motion survive `prefers-reduced-motion`; all durations drop to zero.

## Not canonized

The build carries a few one-off hex values that are not tokens (a darker cast-bar and footer strip `#1c1813`, a few danger border and hover shades such as `#5a2620`, `#6b2a22`, `#f29a91`, an estimated-cost gold `#c9a24a`, a placeholder `#8f8677`). They repeat but were never promoted to tokens, so they are left out of the palette above; promote them in tokens.css before new surfaces reuse them.
