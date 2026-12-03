# Design — Touch Lidar Test

This document describes both the physical/engineering design of the touch-wall prototype and the visual design system of the browser interface.

## 1. Goal & design direction

Find out whether one **Slamtec RPLIDAR C1** mounted at the top of a wall is accurate, fast, and steady enough to turn that wall into a touch surface.

The interface is designed as a **precision measurement instrument**, not a decorative showcase: dark background, crisp ivory scan points, a single vermilion accent for touches and errors, small monospace-aligned readouts, and an unobtrusive HUD that can be hidden completely to inspect the raw sensor field.

## 2. Physical setup

```
            lidar (base on the wall, top to the room, triangle down)
              ▼
   ┌──────────■──────────┐   wall, seen from the front
   │       ╱  │  ╲       │
   │     ╱    │    ╲     │   the scan plane: a fan of rays parallel to the wall,
   │   ╱      ✋     ╲   │   a few cm in front of it
   │ ╱        │        ╲ │
   └──────────┴──────────┘   floor
```

A 2D lidar measures distance around one 360° plane. Mounted flat against the wall with its top facing the room, that plane covers the wall like a thin sheet of glass a few centimetres in front of it. A hand on the wall breaks the plane; angle and distance give its `(x, y)` position in millimetres.

- **Sensor specs (RPLIDAR C1):** ~10 revolutions/s, ~5000 points/s, 0.05–12 m range (~500 points/revolution, 0.72° angular spacing: ~25 mm between rays at 2 m, ~40 mm at 3 m).

## 3. Data & detection pipeline

1. **Read (`bridge/lidar.py`):** Standard scan (`A5 20`) at 460800 baud, 5-byte nodes decoded with check-bit validation and 1-byte sync recovery, grouped into one list of `(angle, mm)` per revolution.
2. **Stream (`bridge/server.py`):** Pre-encodes each revolution once and broadcasts it over Server-Sent Events (`/scan`) to all open browser tabs. Sends `: keepalive` comments on idle timeouts.
3. **Detect (`web/touch.js`):**
   - *Learn the empty wall:* Over `learnRevs` (20 revolutions, ~2 s), store the **nearest** distance seen per 1° bin (`Float32Array(360)`).
   - *Foreground filter:* A point at least `margin` (60 mm) closer than its bin's learned distance, and below the lidar (`y > 0`), is flagged as foreground (`p.fg = true`).
   - *Cluster:* Single-link grouping merges foreground points within `join` (60 mm) of each other; groups smaller than `minPoints` (2) are discarded as noise. Each surviving group's average `(x, y)` is a touch.
4. **Projection zone (`web/touch.js`, optional):** `createCalibrator()` collects 4 corners (one touch held still for `holdRevs`, then released). `calibrate()` checks they form a convex, non-degenerate quad (cross product ≥ `minCornerGap²` at every corner) and solves the homography to the `TARGETS`. With a zone, each touch gets a `screen` position (0..1) and touches outside 0..1 are dropped. Corners are stored in the raw lidar frame (`toRaw`) so rotate/mirror stay free.
5. **Render (`web/render.js`):** Draws the wall on a HiDPI 2D canvas with on-demand `requestAnimationFrame` scheduling (idling between 10 Hz scans when no trail is fading, animating smoothly at 60 fps while trails fade).

## 4. Visual design system

### Visual principles

- **Signal over chrome:** The raw lidar scan and detected touches are always the primary visual elements. UI controls sit at the edges and can be collapsed to a single quiet button.
- **High-contrast instrument palette:** Warm off-black canvas with warm ivory ink avoids harsh pure-white glare in dimly lit exhibition spaces.
- **One accent colour with clear meaning:** Vermilion red (`--touch`) is reserved strictly for active touches, trails, active learning emphasis, the calibration target to touch now, and connection errors.

### Colour palette (`:root` tokens in `web/style.css`)

| Token | Value | Role |
|---|---|---|
| `--bg` | `#0b0b0a` | Page and canvas background |
| `--ink` | `#ece6d3` | Foreground scan points, lidar marker, primary text, active toggle fill |
| `--dim` | `#6f6b62` | Learned background points, secondary labels, `<kbd>` hints, hidden toggle text |
| `--touch` | `#e0523a` | Touch rings, fading trails, current calibration target, error status text, active Learn button border |
| `--surface` | `rgba(20, 19, 17, 0.84)` | Translucent frosted HUD toolbar and toggle button background |
| `--surface-hover` | `rgba(236, 230, 211, 0.1)` | Subtle hover fill on toolbar buttons |
| `--border` | `rgba(236, 230, 211, 0.14)` | Hairline borders, group separators, `<kbd>` outlines |
| `--border-strong` | `rgba(236, 230, 211, 0.3)` | Emphasized border token |

Canvas grid lines use `rgba(236, 230, 211, 0.06)` (1 px) so the 50 cm reference scale is readable without competing with scan dots.

### Typography

- **Font stack:** `--font: ui-sans-serif, -apple-system, Helvetica, Arial, sans-serif` (zero web-font latency).
- **Scale:**
  - Status bar: `13px / 1.4`, `letter-spacing: 0.04em`.
  - Center learning prompt (`#center`): `15px`, uppercase, `letter-spacing: 0.12em`.
  - Canvas touch labels & toolbar buttons: `12px`.
  - Keyboard shortcut badges (`<kbd>`): `10px`.
- **Numeric stability:** Live angle readouts (`.readout`) use `font-variant-numeric: tabular-nums` and a fixed `min-inline-size: 36px` so digits never shift the toolbar horizontally while rotating.

### Spacing & layout rules

- Full-viewport canvas (`100vw × 100vh`, `overflow: hidden`).
- Consistent `16px` outer inset for `#status` (top-left) and `#hud` (bottom-left to bottom-right).
- Lidar origin anchored at horizontal centre (`W / 2`), `56px` from the top (clear of `#status`).
- Viewport scale fits a `4:3` wall area (`view.width × view.width * 0.75`) with `32px` horizontal and `40px` bottom padding.
- `#hud` and `#center` use `pointer-events: none` so they never block interaction; only `#toolbar` and `#toggle-ui` opt back into `pointer-events: auto`.

## 5. Component & interaction patterns

### Collapsible HUD toolbar (`#toolbar` + `#toggle-ui`)

- **Structure:** Grouped instrument dock with `10px` radius, `backdrop-filter: blur(12px)`, and vertical `role="separator"` dividers separating five logical groups: **Background** (`Learn`), **Projection** (`Calibrate`, `Projection`), **Rotation** (`↺`, angle readout, `↻`), **Orientation** (`Mirror`), and **Zoom** (`−`, `+`).
- **Parity between pointer and keyboard:** Every control works both via click and keyboard (`B`, `C`, `P`, `Esc`, `←`/`→` with `Shift` for 10°, `M`, `+`/`−`, `H`). Shortcuts ignore Cmd/Ctrl/Alt combinations so browser shortcuts keep working.
- **Live view adjustments:** Rotating, mirroring, and zooming update the view immediately without forcing a 2-second background re-learn, because background bins are stored in raw lidar angles.
- **Toggle states:** `Mirror`, `Calibrate` (while calibrating) and `Projection` drive its inverted high-contrast active appearance directly from `[aria-pressed="true"]` so visual and accessible state cannot diverge. `Learn` highlights its border/text in `--touch` via `[data-learning="true"]` while learning is active.
- **Hide/show:** Clicking `Hide` (or pressing `H`) sets `hidden` on `#toolbar`, flips `#toggle-ui` to `aria-expanded="false"` with `opacity: 0.65`, and persists `hideControls` in `localStorage`.

### Projection calibration & projection view

- **Targets:** four crosshairs with a 20 px ring, 10% in from each screen corner (`TARGETS`), so they are easy to reach and always inside the image. Done = ivory dot, current = `--touch`, waiting = `--dim`.
- **Hold feedback:** a 5 px arc around the current target fills clockwise from 12 o'clock while the hand is held still. Lifting or moving resets it, which makes clear that the target must be held still.
- **Instruction text** in `#center`: `touch target n of 4 and hold still · Esc cancels`, prefixed with the reason after a failed attempt.
- **Projection view:** no grid or lidar marker (the projected image *is* the reference). Dots, trails and rings use the same styles as the wall view, mapped to full-screen pixels. The status bar ends in `· projection`.

### Animation guidelines

- **UI micro-transitions:** Button background, border, colour, and opacity animate over `140ms ease`, wrapped in `@media (prefers-reduced-motion: no-preference)`.
- **Touch trail:** Recorded touch positions fade linearly from `0.5` to `0` alpha over `1200 ms`, rendered at 60 fps only while trail points exist.

### Responsive & accessibility behaviour

- **Hover safety:** Hover styles are wrapped in `@media (hover: hover)` so touch devices do not get stuck in hover states.
- **Touch targets:** Toolbar buttons enforce `min-inline-size: 32px; min-block-size: 32px` on desktop and expand to `40px × 40px` under `@media (pointer: coarse)`.
- **Keyboard navigation:** `#toolbar` uses `role="toolbar"` and `focusgroup="toolbar wrap"`, with a roving-tabindex fallback in `web/controls.js` when native `focusgroup` is unavailable. Arrow keys navigate toolbar buttons when focus is inside `#toolbar`, and rotate the lidar otherwise.
- **Focus & high contrast:** Clear `2px solid var(--ink)` `:focus-visible` outline with `2px` offset; `@media (forced-colors: active)` maps active toggles and focus rings to `Highlight` / `HighlightText`, and separators use borders so they remain visible in forced-colors mode.

## 6. Key engineering decisions & known limits

- **4-corner homography over a measured rectangle:** handles a keystoned/tilted projector and needs no tape measure; corners are validated so a mis-tap cannot produce a silently wrong mapping.
- **Detection in JS, not Python:** Enables live tuning and Node unit tests while keeping the Python bridge a dumb pipe.
- **Nearest-per-bin background (not average):** Sensor noise skews the learned wall slightly nearer, which reduces false-positive touches.
- **Zero dependencies:** Runs on any exhibition macOS/Linux machine with stock Python 3 and a browser.
- **Known physical limits:**
  - *Thin fingers:* At 2 m, a single finger can fall between 0.72° rays (0–1 points); `minPoints: 2` favours a flat hand (3–8 points).
  - *Occlusion:* Two hands aligned on the same ray from the lidar will hide the lower hand behind the upper one.
  - *Hover sensitivity:* Because the scan plane sits a few cm in front of the wall, a close hover counts as a touch.
  - *Physical movement:* Moving the lidar invalidates the learned background; press `B` / **Learn** to re-capture.

## 7. Guidelines for future design changes

- Add all new colours as `:root` tokens in `web/style.css` and read them once in `web/app.js` when needed on canvas.
- Keep `#status` and `#hud` aligned to the `16px` margin grid and preserve the ability to hide all controls cleanly.
- Never add heavy chrome, gradients, or continuous idle animations that distract from the sensor readout or waste GPU frames.
