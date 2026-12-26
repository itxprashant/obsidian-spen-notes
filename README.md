# S Pen Notes

A Samsung Notes-inspired handwriting, sketching, and PDF annotation plugin for Obsidian (`isDesktopOnly: false`), designed for Galaxy Tab S Pen tablets and desktop.

Notes are stored as compact `.spen` JSON files right inside your Obsidian vault so they sync with any vault sync method (e.g., Remotely Save, Git, Syncthing).

## Features

### S Pen & Touch Handling
- **Pen vs. touch separation:** `Finger drawing` is off by default — S Pen draws, single finger pans/scrolls, two-finger pinch zooms.
- **Gestures:** Two-finger tap to undo, three-finger tap to redo.
- **Palm rejection:** Ignores stray touch events right after S Pen contact.
- **S Pen side button:** Hold to temporarily switch to Eraser (configurable to Lasso or Disabled).
- **Hover cursor:** Live preview of ink color, thickness, highlighter chisel, or eraser radius under the S Pen tip.
- **Low-latency dual-canvas rendering:** Captures coalesced hardware samples (`getCoalescedEvents()`) with zero post-release stroke shifting.
- **Lock canvas:** Padlock toggle in the header blocks all pen, mouse, wheel, and single-finger input while still allowing two-finger pan and pinch-zoom.

### Pens, Tools & Editing
- **5 pen styles:** Fountain, Calligraphy (flat chisel nib with tilt modulation), Ballpoint, Pencil (continuous graphite grain + tilt shading), and Brush.
- **Highlighter:** Drawn underneath ink (`multiply` blend on light paper), with optional straight-line mode.
- **Hold-to-snap shapes:** Pause briefly at the end of a stroke to snap lines (0°/45°/90°), rectangles/squares, circles/ellipses, and triangles.
- **Eraser:** Erase by stroke or real geometric area splitting (plus `Erase highlighter only` and `Erase all on page`).
- **Lasso & Rectangle select:** Move, scale, rotate, recolor, adjust thickness, duplicate, or delete strokes, text boxes, and images.
- **Ruler straightedge:** Drag to move, drag either end to rotate (snaps to 45°), and draw along either edge for crisp straight lines.
- **Text boxes & sticky notes:** Inline editor with bold, italic, and font size controls.
- **Favorites & quick colors:** 3 one-tap color dots on the toolbar pill plus a saved pen presets drawer.

### Pages, Templates, PDF & Export
- **Scrolling modes:** Individual pages or infinite vertical canvas.
- **11 templates:** Blank, Narrow/Medium/Wide Ruled, Ruled + Margin, Small/Medium/Engineering Grid, Dotted, Cornell, and Checklist.
- **8 paper colors** with optional **Adjust colors in dark mode** preview adaptation.
- **Page sorter drawer:** Live thumbnails to jump, add, duplicate, reorder, or delete pages.
- **PDF import:** Annotate PDF pages offline using Obsidian's built-in `loadPdfJs()`.
- **Images:** Insert, move, resize, and rotate images on any page.
- **Export:** Multi-page PDF (pure-TS offline writer), PNG, or vector SVG (exports true paper and ink colors even in dark mode).

## Toolbar & Shortcuts

- Tap the active tool icon again to open its settings popover (nib style, live preview, thickness, opacity, color).
- Drag the grip handle on the floating pill to dock Top, Bottom, Left, Right, float anywhere, or collapse it to a button.
- Desktop shortcuts: `P` Pen, `H` Highlighter, `E` Eraser, `L`/`S` Lasso, `T` Text, `R` Ruler, `Space`+drag Pan, `Ctrl/Cmd+Z` Undo, `Ctrl/Cmd+Shift+Z` or `Ctrl/Cmd+Y` Redo, `Ctrl/Cmd+0` Fit width, `Ctrl/Cmd+Wheel` Zoom, `Delete`/`Backspace` Delete selection.

## Build & Install

```bash
npm install
npm run build
npm test
```

Copy (or symlink on desktop) `manifest.json`, `main.js`, and `styles.css` into:

```text
<your-vault>/.obsidian/plugins/spen-notes/
```

Then enable **S Pen Notes** under **Settings → Community plugins** in Obsidian (on Android tablets, restart Obsidian after copying updated files).

## Creating a Note

- Tap the **pen** ribbon icon (in the left drawer on mobile)
- Run **S Pen Notes: Create new S Pen note** from the Command Palette (`ruled`, `infinite canvas`, and `dark paper` variants included)
- Right-click / long-press any folder → **New S Pen note**

## Development

See [`AGENTS.md`](AGENTS.md) for architecture notes, invariants, and the verification checklist.
