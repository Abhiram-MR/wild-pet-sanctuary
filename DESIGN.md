# Design System — Wild Pet Sanctuary

## Visual World

**Sunlit Field Herbarium & Conservatory** (Experience mode). The full-viewport Three.js WebGL sanctuary leads immediately; interface chrome recedes into tactile archival vellum pills and warm offset-shadow panels that shift into nocturnal slate under Moonlight mode.

## Color Tokens

### Daylight & Golden Hour (`:root`)
- `--bg`: `#CFE3E8` — sunlit sky ground backing
- `--surface`: `#F5EFE4` — warm archival vellum primary chrome
- `--surface-2`: `#EFE7D8` — pressed linen secondary surface
- `--ink`: `#1F2B21` — deep botanical moss ink (12.87:1 on `--surface`)
- `--accent`: `#A44C26` — cedar terracotta accent (5.7:1 white-on-accent; 4.68:1+ on `--surface` & `--surface-2`)
- `--on-accent`: `#FFFFFF`
- `--hairline`: `rgba(31, 43, 33, 0.14)`
- `--scrim`: `rgba(31, 43, 33, 0.28)`

### Moonlight (`:root[data-theme="moonlight"]`)
- `--bg`: `#0F1722`
- `--surface`: `#17202B` — nocturnal slate
- `--surface-2`: `#212D3C`
- `--ink`: `#E8E4D9` — warm moonlit parchment (12.94:1 on `--surface`)
- `--accent`: `#E09F5A` — lantern amber (7.26:1 with `--on-accent`)
- `--on-accent`: `#17202B`
- `--hairline`: `rgba(232, 228, 217, 0.16)`
- `--scrim`: `rgba(6, 10, 16, 0.45)`

## Typography

- **Display:** `Bricolage Grotesque` (sanctuary wordmark, species & pet names, drawer headings)
- **Body / UI:** `Source Sans 3` (controls, field notes, zone feedback)
- **Tabular Data:** `JetBrains Mono` with `tabular-nums` (compass bearings `N`/`S`/`E`/`W`, species counts `X/18`, bond percentages, body multipliers)

## Elevation & Surface Grammar

- **Single elevation declaration per surface:**
  - `.chrome-pill` — 1px hairline border (`--hairline`), opaque `--surface`, zero shadow.
  - `.chrome-panel` — warm offset shadow (`--elev`), opaque `--surface`, zero hairline clutter.
- **No decorative `backdrop-blur`**, **no eyebrow/kicker labels above headings**, **no emoji icons** (consistent 2px `lucide-react` strokes + bespoke Herbarium sprig emblem & 12-o'clock compass needle SVG).
- **Themed browser surfaces:** `::selection`, `caret-color`, `text-underline-offset`, `:focus-visible` (including `<canvas>`), custom `.journal-scroll` thin scrollbar, and brass-ticked `.brass-slider` range inputs with an exact `1.00×` home tick.

## Motion Grammar (`motion/react`)

- Wrapped at root in `<MotionConfig reducedMotion="user">`; CSS animations independently guarded under `@media (prefers-reduced-motion: reduce)`.
- `SPRING` (`stiffness: 420, damping: 32`): shared-element `layoutId` pills (`lighting-indicator`, `active-biome`, `active-coat`, `journal-tab`), hover cards, drawer slide.
- `SOFT_SPRING` (`visualDuration: 0.34, bounce: 0.12`): `ControlDock` mode morph, `DiscoveryToast` archival stamp, `BondMeter` heart pulse, `FieldJournal` staggered entry reveal.
- `COMPASS_SPRING` (`stiffness: 170, damping: 16`): shortest-path cumulative magnetic compass needle.

## Z-Index Ladder

- `z-10`: `FloatingHoverLabel`
- `z-20`: `TopBar`, `ControlDock`, `DiscoveryToast`
- `z-30`: `BodyPopover`, initial loading veil, WebGL fallback alert
- `z-40`: `FieldJournal` modal drawer
