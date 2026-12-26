# AGENTS.md — S Pen Notes (`obsidian-spen-notes`)

Samsung Notes-inspired handwriting, sketching, and PDF annotation plugin for Obsidian (`isDesktopOnly: false`), built for Samsung Galaxy Tab S10 Lite (`SM_X400`) with S Pen and desktop Linux.

## Stack & Commands

- **TypeScript + esbuild** targeting ES2020 (browser CJS bundle: `main.js`)
- **Build & typecheck:** `npm run build` (`tsc --noEmit && node esbuild.config.mjs`)
- **Watch mode:** `npm run dev`
- **Unit tests (core pure-TS logic):** `npm test` (bundles `scripts/test-core.ts` with esbuild into `/tmp/spen-test.mjs` and runs it in Node)

Run both `npm run build` and `npm test` before deploying or pushing changes.

## Repository Layout

```text
manifest.json          Obsidian plugin manifest (id: spen-notes, isDesktopOnly: false)
styles.css             One UI-inspired UI chrome + mobile CSS resets
scripts/test-core.ts   Unit tests for geometry, shapes, eraser, lasso, storage, history
src/
  main.ts              Plugin entry, ribbon icon, commands, file-menu integration, .spen creation
  settings.ts          SpenSettingTab and settings persistence
  types.ts             Document schema (.spen v1), strokes, shapes, pages, tool state
  constants.ts         Page presets, templates, palettes, defaults, dark-mode color adaptation
  history.ts           Command-based immutable undo/redo stack (150 steps)
  geometry.ts          Pure math: hit-testing, area-eraser splitting, lasso polygon, shape snap, transforms
  renderer.ts          Canvas renderer: templates, 5 pen engines, highlighter, shapes, images, text, ruler
  pdf-export.ts        Pure-TS multi-page PDF exporter, SVG/PNG export, Obsidian loadPdfJs() importer
  storage.ts           Compact JSON serialization/deserialization (strips runtime _bbox, rounds coords)
  icons.ts             Inline SVG UI icons and illustrated pen nib icons
  view.ts              SpenNoteView (TextFileView), dual-canvas loop, S Pen/touch/lock pipeline
  ui/toolbar.ts        Top header bar, draggable/dockable floating pill toolbar, popovers
  ui/overlays.ts       Page sorter drawer, selection floating action bar, inline text/sticky editor
```

## Local Deployment

- **Desktop Obsidian:** symlink this repository directory into `<vault>/.obsidian/plugins/spen-notes` and enable `"spen-notes"` in `<vault>/.obsidian/community-plugins.json`.
- **Android tablet (via ADB):** push the 3 runtime artifacts (never `node_modules/` or `src/`):
  ```bash
  adb push manifest.json main.js styles.css /sdcard/Documents/obsidian/.obsidian/plugins/spen-notes/
  ```
  Ensure `"spen-notes"` is listed in the tablet vault's `.obsidian/community-plugins.json`, then restart Obsidian (`am force-stop md.obsidian` + reopen) to reload CSS/JS cleanly.

## Design Invariants (Do Not Break)

1. **Zero stroke shift on release:** `finishStroke()` in `src/view.ts` must commit the exact points rendered on `liveCanvas`. Do **not** run post-release smoothing/simplification on `stroke.points`, and do **not** render speculative `getPredictedEvents()` tails that vanish on `pointerup`. Use `getCoalescedEvents()` only for high-rate S Pen sampling.
2. **Canvas Lock mode (`toolState.canvasLocked`):** When locked, block all drawing, erasing, lasso, text editing, ruler dragging, hover cursor, single-finger touch pan, single mouse drag/wheel scroll, status-pill zoom reset, and 2/3-finger tap undo/redo. **Allow only two-finger pan and pinch-zoom** (`touches.size >= 2`). Keep the header padlock button clickable and highlighted.
3. **Single coordinate transform source of truth:** All hit-testing, ink, selection, text boxes, images, and overlays must go through `screenToWorld`, `worldToScreen`, `pageToWorld`, and `worldToPage` in `src/view.ts`.
4. **Obsidian Mobile CSS specificity:** Obsidian's mobile stylesheet sets aggressive global `button` padding/backgrounds and chunky `input[type="range"]` thumbs. Keep explicit `.spen-root button.<class>` resets (`padding: 0 !important`, fixed `min`/`max` dimensions, transparent backgrounds) and custom `::-webkit-slider-*` rules in `styles.css`. Verify UI changes visually on the tablet when possible.
5. **Header slot ordering:** `.spen-header` must mount inside `.spen-header-slot` (placed **before** `.spen-viewport` in `.spen-root`) so it stays pinned at the top of the view instead of being pushed below the canvas.
6. **Print-true exports:** PNG, PDF, and SVG exports call the renderer with `darkModeUi = false, darkModeAdapt = false` so white notes never export dark-inverted just because Obsidian is using dark theme.
7. **Zero PDF bundle bloat:** PDF import uses Obsidian's built-in `loadPdfJs()`. PDF export uses the pure-TS writer in `src/pdf-export.ts`. Do not bundle `pdfjs-dist` or heavy external PDF libraries.
8. **Safe mobile lifecycle saving:** Keep debounced auto-save plus immediate flush on `onClose()` and `visibilitychange` (tablet sleep / app switching).
9. **Compact `.spen` files:** Keep runtime caches (`_bbox`) stripped in `serializeDocument()` and rebuilt in `deserializeDocument()`.
10. **Highlighter layering:** Always render highlighters beneath regular pen strokes in `renderFullPage()`, using `multiply` on light paper and translucent `source-over` on dark paper.
11. **Secrets & device identifiers:** Never commit `data.json`, vault notes, ADB serials, or local IP addresses. Keep `data.json` and `main.js` gitignored.
12. **Samsung WebView S Pen side-button quirk (`SM_X400`):** Android WebView omits `pointerdown`/`pointerup` and reports `pointermove` with `buttons === 1, pressure === 0` (instead of `buttons & 32`) while the S Pen side button is held. Keep the `syntheticEraseActive` fallback in `src/view.ts` (alongside explicit `pointerType === "eraser"` and `button === 2 | 5` / `buttons & (2 | 32 | 64)` checks) and finalize it on release, `pointerup`, or `pointerleave`.

## Release / Verification Checklist

- `npm run build` passes with zero TypeScript errors.
- `npm test` reports all core tests passing.
- On tablet changes, check `logcat -s chromium:E` for WebView JS errors and confirm toolbar icons, popovers, and Lock Canvas visually via screenshot.
