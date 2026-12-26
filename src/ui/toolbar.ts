import {
  HIGHLIGHTER_COLORS,
  PAGE_TEMPLATES,
  PAPER_COLORS,
  PEN_COLORS,
  PEN_META,
  STICKY_NOTE_COLORS,
  isDarkColor,
} from "../constants";
import { uid } from "../geometry";
import { ICONS, penNibIcon } from "../icons";
import { drawStroke } from "../renderer";
import type {
  PageTemplate,
  PenPreset,
  PenType,
  ScrollMode,
  SpenDocument,
  ToolbarDock,
  ToolState,
  ToolType,
} from "../types";

export interface ToolbarCallbacks {
  onStateChange: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleRuler: () => void;
  isRulerVisible: () => boolean;
  onTogglePageSorter: () => void;
  onInsertImage: () => void;
  onImportPdf: () => void;
  onAddTextBox: () => void;
  onAddStickyNote: (bgColor: string) => void;
  onAddPage: () => void;
  onClearPage: () => void;
  onSetTemplate: (tpl: PageTemplate, applyAll: boolean) => void;
  onSetPaperColor: (hex: string, applyAll: boolean) => void;
  onSetScrollMode: (mode: ScrollMode) => void;
  onExportPng: () => void;
  onExportPdf: () => void;
  onExportSvg: () => void;
  onPersistToolPrefs: () => void;
  getDocument: () => SpenDocument;
  getCurrentPageIndex: () => number;
  getCanUndo: () => boolean;
  getCanRedo: () => boolean;
  isDarkUi: () => boolean;
  onTitleChange: (title: string) => void;
}

export type PopoverId =
  | null
  | "pen"
  | "highlighter"
  | "eraser"
  | "lasso"
  | "favorites"
  | "insert"
  | "more"
  | "templates";

export class SpenToolbar {
  private root: HTMLElement;
  private headerEl: HTMLElement;
  private dockEl: HTMLElement;
  private popoverEl: HTMLElement;
  private titleInput: HTMLInputElement;
  private undoBtn: HTMLButtonElement;
  private redoBtn: HTMLButtonElement;
  private readBtn: HTMLButtonElement;
  private lockBtn: HTMLButtonElement;
  private openPopover: PopoverId = null;
  private state: ToolState;
  private cb: ToolbarCallbacks;
  private outsideHandler: (e: PointerEvent) => void;
  private toolButtons = new Map<string, HTMLButtonElement>();
  private quickColorEls: HTMLElement[] = [];

  constructor(container: HTMLElement, state: ToolState, cb: ToolbarCallbacks) {
    this.root = container;
    this.state = state;
    this.cb = cb;

    // Mount header inside headerSlot (top), while dock/popover float inside rootEl
    this.headerEl = this.root.querySelector<HTMLElement>(".spen-header-slot")?.createDiv({ cls: "spen-header" })
      ?? this.root.createDiv({ cls: "spen-header" });
    this.dockEl = this.root.createDiv({ cls: "spen-toolbar-dock" });
    this.popoverEl = this.root.createDiv({ cls: "spen-popover is-hidden" });

    this.undoBtn = document.createElement("button");
    this.redoBtn = document.createElement("button");
    this.readBtn = document.createElement("button");
    this.lockBtn = document.createElement("button");
    this.titleInput = document.createElement("input");

    this.outsideHandler = (e: PointerEvent) => {
      if (!this.openPopover) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (this.popoverEl.contains(target) || this.dockEl.contains(target) || this.headerEl.contains(target)) {
        return;
      }
      this.closePopover();
    };
    window.addEventListener("pointerdown", this.outsideHandler, true);

    this.buildHeader();
    this.buildDock();
    this.applyDockPosition();
    this.sync();
  }

  destroy(): void {
    window.removeEventListener("pointerdown", this.outsideHandler, true);
    this.headerEl.remove();
    this.dockEl.remove();
    this.popoverEl.remove();
  }

  setTitle(title: string): void {
    if (document.activeElement !== this.titleInput) {
      this.titleInput.value = title;
    }
  }

  closePopover(): void {
    this.openPopover = null;
    this.popoverEl.addClass("is-hidden");
    this.popoverEl.empty();
  }

  private buildHeader(): void {
    const left = this.headerEl.createDiv({ cls: "spen-header-left" });
    this.titleInput = left.createEl("input", {
      cls: "spen-title-input",
      attr: { type: "text", "aria-label": "Note title", spellcheck: "false" },
    });
    this.titleInput.value = this.cb.getDocument().title;
    this.titleInput.addEventListener("change", () => {
      const next = this.titleInput.value.trim();
      if (next) this.cb.onTitleChange(next);
    });
    this.titleInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        this.titleInput.blur();
      }
    });

    const right = this.headerEl.createDiv({ cls: "spen-header-right" });

    this.undoBtn = this.makeIconBtn(right, ICONS.undo, "Undo (2-finger tap)", () => this.cb.onUndo());
    this.redoBtn = this.makeIconBtn(right, ICONS.redo, "Redo (3-finger tap)", () => this.cb.onRedo());

    this.readBtn = this.makeIconBtn(right, ICONS.book, "Read mode (disable ink)", () => {
      this.state.readOnly = !this.state.readOnly;
      this.closePopover();
      this.sync();
      this.cb.onStateChange();
    });

    this.lockBtn = this.makeIconBtn(right, ICONS.unlock, "Lock canvas (two-finger movement only)", () => {
      this.state.canvasLocked = !this.state.canvasLocked;
      this.closePopover();
      this.sync();
      this.cb.onStateChange();
    });

    this.makeIconBtn(right, ICONS.pages, "Page sorter", () => {
      this.closePopover();
      this.cb.onTogglePageSorter();
    });

    const insertBtn = this.makeIconBtn(right, ICONS.plus, "Insert", () => {
      this.togglePopover("insert", insertBtn);
    });

    const moreBtn = this.makeIconBtn(right, ICONS.more, "More options", () => {
      this.togglePopover("more", moreBtn);
    });
  }

  private buildDock(): void {
    this.dockEl.empty();
    this.toolButtons.clear();
    this.quickColorEls = [];

    if (this.state.toolbarCollapsed) {
      const expand = this.dockEl.createEl("button", {
        cls: "spen-fab-expand",
        attr: { title: "Show S Pen toolbar" },
      });
      expand.innerHTML = ICONS.pen;
      expand.addEventListener("click", () => {
        this.state.toolbarCollapsed = false;
        this.buildDock();
        this.applyDockPosition();
        this.sync();
      });
      return;
    }

    // Drag / Dock grip handle
    const grip = this.dockEl.createDiv({
      cls: "spen-dock-grip",
      attr: { title: "Drag to float or dock toolbar" },
    });
    grip.innerHTML = ICONS.grip;
    this.wireToolbarDrag(grip);

    // Core tool buttons
    const penBtn = this.makeToolBtn("pen", ICONS.pen, "Pen", () => {
      if (this.state.activeTool === "pen" && !this.state.readOnly) {
        this.togglePopover("pen", penBtn);
      } else {
        this.selectTool("pen");
      }
    });
    // Tiny color indicator dot under pen icon
    const penDot = penBtn.createSpan({ cls: "spen-tool-dot" });
    penDot.dataset.role = "pen-dot";

    const hlBtn = this.makeToolBtn("highlighter", ICONS.highlighter, "Highlighter", () => {
      if (this.state.activeTool === "highlighter" && !this.state.readOnly) {
        this.togglePopover("highlighter", hlBtn);
      } else {
        this.selectTool("highlighter");
      }
    });
    const hlDot = hlBtn.createSpan({ cls: "spen-tool-dot" });
    hlDot.dataset.role = "hl-dot";

    const eraserBtn = this.makeToolBtn("eraser", ICONS.eraser, "Eraser", () => {
      if (this.state.activeTool === "eraser" && !this.state.readOnly) {
        this.togglePopover("eraser", eraserBtn);
      } else {
        this.selectTool("eraser");
      }
    });

    const lassoBtn = this.makeToolBtn("lasso", ICONS.lasso, "Lasso Select", () => {
      if (this.state.activeTool === "lasso" && !this.state.readOnly) {
        this.togglePopover("lasso", lassoBtn);
      } else {
        this.selectTool("lasso");
      }
    });

    this.makeToolBtn("text", ICONS.text, "Text Box", () => {
      this.closePopover();
      this.selectTool("text");
    });

    const rulerBtn = this.makeToolBtn("ruler", ICONS.ruler, "Ruler", () => {
      this.closePopover();
      this.cb.onToggleRuler();
      this.sync();
    });
    void rulerBtn;

    this.makeToolBtn("pan", ICONS.hand, "Hand / Pan", () => {
      this.closePopover();
      this.selectTool("pan");
    });

    // Divider
    this.dockEl.createDiv({ cls: "spen-dock-sep" });

    // 3 Quick Favorite Color Dots (exact Samsung Notes signature!)
    const colorsWrap = this.dockEl.createDiv({ cls: "spen-quick-colors" });
    for (let i = 0; i < 3; i++) {
      const dot = colorsWrap.createEl("button", {
        cls: "spen-quick-color-dot",
        attr: { title: "Quick ink color" },
      });
      dot.addEventListener("click", () => {
        const c = this.state.quickColors[i];
        if (!c) return;
        this.state.penColor = c;
        this.state.activeTool = "pen";
        this.state.readOnly = false;
        this.sync();
        this.cb.onStateChange();
        this.cb.onPersistToolPrefs();
      });
      this.quickColorEls.push(dot);
    }

    // Favorites drawer button
    const favBtn = this.makeToolBtn("favorites", ICONS.star, "Favorite Pens", () => {
      this.togglePopover("favorites", favBtn);
    });

    // Divider + collapse
    this.dockEl.createDiv({ cls: "spen-dock-sep" });
    const collapseBtn = this.makeIconBtn(this.dockEl, ICONS.collapse, "Minimize toolbar", () => {
      this.closePopover();
      this.state.toolbarCollapsed = true;
      this.buildDock();
      this.applyDockPosition();
    });
    collapseBtn.addClass("spen-dock-mini-btn");
  }

  private wireToolbarDrag(grip: HTMLElement): void {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    grip.addEventListener("pointerdown", (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      grip.setPointerCapture(e.pointerId);
      const rect = this.dockEl.getBoundingClientRect();
      const parentRect = this.root.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left - parentRect.left;
      origTop = rect.top - parentRect.top;
      this.closePopover();
      this.dockEl.addClass("is-dragging");
    });

    grip.addEventListener("pointermove", (e: PointerEvent) => {
      if (!dragging) return;
      const parentRect = this.root.getBoundingClientRect();
      const x = Math.max(8, Math.min(parentRect.width - 60, origLeft + (e.clientX - startX)));
      const y = Math.max(52, Math.min(parentRect.height - 60, origTop + (e.clientY - startY)));
      this.state.toolbarDock = "floating";
      this.state.floatingPos = { x, y };
      this.applyDockPosition();
    });

    const endDrag = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      this.dockEl.removeClass("is-dragging");
      try {
        grip.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      // Snap to nearest edge if dragged close to top/bottom/left/right
      const parentRect = this.root.getBoundingClientRect();
      const pos = this.state.floatingPos;
      if (pos) {
        let nextDock: ToolbarDock = "floating";
        if (pos.y < 82) nextDock = "top";
        else if (pos.y > parentRect.height - 84) nextDock = "bottom";
        else if (pos.x < 68) nextDock = "left";
        else if (pos.x > parentRect.width - 108) nextDock = "right";
        this.state.toolbarDock = nextDock;
        if (nextDock !== "floating") {
          this.state.floatingPos = null;
        }
      }
      this.applyDockPosition();
      this.cb.onPersistToolPrefs();
    };

    grip.addEventListener("pointerup", endDrag);
    grip.addEventListener("pointercancel", endDrag);
  }

  applyDockPosition(): void {
    this.dockEl.removeClass("dock-top", "dock-bottom", "dock-left", "dock-right", "dock-floating", "is-collapsed");
    if (this.state.toolbarCollapsed) {
      this.dockEl.addClass("is-collapsed");
      this.dockEl.style.left = "";
      this.dockEl.style.top = "";
      return;
    }
    const dock = this.state.toolbarDock;
    this.dockEl.addClass(`dock-${dock}`);
    if (dock === "floating" && this.state.floatingPos) {
      this.dockEl.style.left = `${this.state.floatingPos.x}px`;
      this.dockEl.style.top = `${this.state.floatingPos.y}px`;
    } else {
      this.dockEl.style.left = "";
      this.dockEl.style.top = "";
    }
  }

  private selectTool(tool: ToolType): void {
    this.state.activeTool = tool;
    this.state.readOnly = false;
    this.closePopover();
    this.sync();
    this.cb.onStateChange();
  }

  sync(): void {
    const locked = this.state.canvasLocked;
    this.undoBtn.disabled = locked || !this.cb.getCanUndo();
    this.redoBtn.disabled = locked || !this.cb.getCanRedo();
    this.readBtn.toggleClass("is-active", this.state.readOnly && !locked);
    this.lockBtn.innerHTML = locked ? ICONS.lock : ICONS.unlock;
    this.lockBtn.toggleClass("is-active", locked);
    this.lockBtn.setAttr(
      "title",
      locked ? "Unlock canvas" : "Lock canvas (two-finger movement only)"
    );
    this.dockEl.toggleClass("is-locked", locked);

    const active = this.state.readOnly || locked ? "" : this.state.activeTool;
    for (const [key, btn] of this.toolButtons.entries()) {
      if (key === "ruler") {
        btn.toggleClass("is-active", this.cb.isRulerVisible());
      } else if (key === "favorites") {
        btn.toggleClass("is-active", this.openPopover === "favorites");
      } else {
        btn.toggleClass("is-active", active === key);
      }
    }

    const penDot = this.dockEl.querySelector<HTMLElement>('[data-role="pen-dot"]');
    if (penDot) penDot.style.background = this.state.penColor;
    const hlDot = this.dockEl.querySelector<HTMLElement>('[data-role="hl-dot"]');
    if (hlDot) hlDot.style.background = this.state.highlighterColor;

    const lassoBtn = this.toolButtons.get("lasso");
    if (lassoBtn) {
      lassoBtn.innerHTML = this.state.lassoMode === "rect" ? ICONS.rectSelect : ICONS.lasso;
    }

    this.quickColorEls.forEach((dot, idx) => {
      const c = this.state.quickColors[idx];
      if (!c) {
        dot.style.display = "none";
        return;
      }
      dot.style.display = "";
      dot.style.background = c;
      dot.toggleClass(
        "is-active",
        this.state.activeTool === "pen" &&
          !this.state.readOnly &&
          this.state.penColor.toLowerCase() === c.toLowerCase()
      );
      dot.toggleClass("is-light-swatch", !isDarkColor(c));
    });
  }

  private makeIconBtn(
    parent: HTMLElement,
    svg: string,
    title: string,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = parent.createEl("button", {
      cls: "spen-icon-btn",
      attr: { title, "aria-label": title },
    });
    btn.innerHTML = svg;
    btn.addEventListener("click", onClick);
    return btn;
  }

  private makeToolBtn(
    id: string,
    svg: string,
    title: string,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = this.dockEl.createEl("button", {
      cls: "spen-tool-btn",
      attr: { title, "aria-label": title },
    });
    btn.innerHTML = svg;
    btn.addEventListener("click", onClick);
    this.toolButtons.set(id, btn);
    return btn;
  }

  private togglePopover(id: PopoverId, anchor: HTMLElement): void {
    if (this.openPopover === id) {
      this.closePopover();
      this.sync();
      return;
    }
    this.openPopover = id;
    this.popoverEl.empty();
    this.popoverEl.removeClass("is-hidden");

    switch (id) {
      case "pen":
        this.renderPenPopover();
        break;
      case "highlighter":
        this.renderHighlighterPopover();
        break;
      case "eraser":
        this.renderEraserPopover();
        break;
      case "lasso":
        this.renderLassoPopover();
        break;
      case "favorites":
        this.renderFavoritesPopover();
        break;
      case "insert":
        this.renderInsertPopover();
        break;
      case "more":
        this.renderMorePopover();
        break;
      case "templates":
        this.renderTemplatesPopover();
        break;
    }

    this.positionPopover(anchor);
    this.sync();
  }

  private positionPopover(anchor: HTMLElement): void {
    const rootRect = this.root.getBoundingClientRect();
    const aRect = anchor.getBoundingClientRect();
    // Temporarily measure
    this.popoverEl.style.left = "0px";
    this.popoverEl.style.top = "0px";
    const popW = Math.min(320, Math.max(200, this.popoverEl.offsetWidth || 280));
    const popH = this.popoverEl.offsetHeight || 260;

    let left = aRect.left - rootRect.left + aRect.width / 2 - popW / 2;
    let top = aRect.bottom - rootRect.top + 10;

    // Flip above if near bottom
    if (top + popH > rootRect.height - 14) {
      top = Math.max(54, aRect.top - rootRect.top - popH - 10);
    }
    // Docked left/right: open beside toolbar
    if (this.state.toolbarDock === "left" && this.dockEl.contains(anchor)) {
      left = aRect.right - rootRect.left + 12;
      top = aRect.top - rootRect.top;
    } else if (this.state.toolbarDock === "right" && this.dockEl.contains(anchor)) {
      left = aRect.left - rootRect.left - popW - 12;
      top = aRect.top - rootRect.top;
    }

    left = Math.max(10, Math.min(rootRect.width - popW - 10, left));
    top = Math.max(52, Math.min(rootRect.height - popH - 10, top));

    this.popoverEl.style.left = `${Math.round(left)}px`;
    this.popoverEl.style.top = `${Math.round(top)}px`;
  }

  private renderStrokePreview(
    parent: HTMLElement,
    isHighlighter: boolean
  ): () => void {
    const wrap = parent.createDiv({ cls: "spen-stroke-preview" });
    const canvas = wrap.createEl("canvas", {
      attr: { width: "260", height: "54" },
    });
    const ctx = canvas.getContext("2d");

    const draw = () => {
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const pts = [];
      for (let i = 0; i <= 28; i++) {
        const t = i / 28;
        pts.push({
          x: 22 + t * 216,
          y: 27 + Math.sin(t * Math.PI * 2) * 11,
          p: 0.25 + Math.sin(t * Math.PI) * 0.72,
        });
      }
      const bg = this.cb.isDarkUi() ? "#1f2228" : "#f8fafc";
      drawStroke(
        ctx,
        {
          id: "preview",
          tool: isHighlighter ? "highlighter" : "pen",
          penType: isHighlighter ? "calligraphy" : this.state.penType,
          color: isHighlighter ? this.state.highlighterColor : this.state.penColor,
          size: isHighlighter ? this.state.highlighterSize : this.state.penSize,
          opacity: isHighlighter ? this.state.highlighterOpacity : this.state.penOpacity,
          points: pts,
        },
        bg,
        false
      );
    };
    draw();
    return draw;
  }

  private renderPenPopover(): void {
    const p = this.popoverEl;
    p.createDiv({ cls: "spen-pop-title", text: "Pen style" });

    // 5 Samsung Notes pen nib selector cards
    const penRow = p.createDiv({ cls: "spen-nib-row" });
    const penTypes: PenType[] = ["fountain", "calligraphy", "ballpoint", "pencil", "brush"];

    let redrawPreview = () => {};
    const updateNibs = () => {
      penRow.empty();
      for (const pt of penTypes) {
        const card = penRow.createEl("button", {
          cls: `spen-nib-btn ${this.state.penType === pt ? "is-active" : ""}`,
          attr: { title: PEN_META[pt].label },
        });
        card.innerHTML = penNibIcon(pt, this.state.penColor);
        card.createSpan({ cls: "spen-nib-label", text: PEN_META[pt].label });
        card.addEventListener("click", () => {
          this.state.penType = pt;
          this.state.penSize = Math.max(
            PEN_META[pt].minSize,
            Math.min(PEN_META[pt].maxSize, this.state.penSize)
          );
          updateNibs();
          redrawPreview();
          this.cb.onStateChange();
          this.cb.onPersistToolPrefs();
        });
      }
    };
    updateNibs();

    redrawPreview = this.renderStrokePreview(p, false);

    // Thickness slider
    const meta = PEN_META[this.state.penType];
    this.addSlider(p, "Thickness", this.state.penSize, 1, Math.max(24, meta.maxSize), 0.5, (v) => {
      this.state.penSize = v;
      redrawPreview();
      this.cb.onStateChange();
      this.cb.onPersistToolPrefs();
    }, (v) => `${v.toFixed(1)} px`);

    // Opacity slider
    this.addSlider(p, "Opacity", Math.round(this.state.penOpacity * 100), 15, 100, 1, (v) => {
      this.state.penOpacity = v / 100;
      redrawPreview();
      this.cb.onStateChange();
      this.cb.onPersistToolPrefs();
    }, (v) => `${v}%`);

    // Color palette + custom picker
    this.renderColorPalette(p, PEN_COLORS, this.state.penColor, (hex) => {
      this.state.penColor = hex;
      // Rotate into quick colors if not present
      if (!this.state.quickColors.some((c) => c.toLowerCase() === hex.toLowerCase())) {
        this.state.quickColors = [hex, ...this.state.quickColors.slice(0, 2)];
      }
      updateNibs();
      redrawPreview();
      this.sync();
      this.cb.onStateChange();
      this.cb.onPersistToolPrefs();
    });

    // Save to favorites button
    const favRow = p.createDiv({ cls: "spen-pop-footer" });
    const addFav = favRow.createEl("button", { cls: "spen-pill-btn is-primary" });
    addFav.innerHTML = `${ICONS.star}<span>Add to favorites</span>`;
    addFav.addEventListener("click", () => {
      this.state.favorites.push({
        id: uid("fav"),
        tool: "pen",
        penType: this.state.penType,
        color: this.state.penColor,
        size: this.state.penSize,
        opacity: this.state.penOpacity,
      });
      this.cb.onPersistToolPrefs();
      this.closePopover();
    });
  }

  private renderHighlighterPopover(): void {
    const p = this.popoverEl;
    p.createDiv({ cls: "spen-pop-title", text: "Highlighter" });

    const redrawPreview = this.renderStrokePreview(p, true);

    // Straight line toggle (Samsung Notes signature!)
    this.addToggleRow(p, ICONS.straightLine, "Straight line mode", this.state.highlighterStraight, (v) => {
      this.state.highlighterStraight = v;
      this.cb.onPersistToolPrefs();
    });

    this.addSlider(p, "Width", this.state.highlighterSize, 8, 48, 1, (v) => {
      this.state.highlighterSize = v;
      redrawPreview();
      this.cb.onPersistToolPrefs();
    }, (v) => `${v} px`);

    this.addSlider(p, "Opacity", Math.round(this.state.highlighterOpacity * 100), 15, 75, 1, (v) => {
      this.state.highlighterOpacity = v / 100;
      redrawPreview();
      this.cb.onPersistToolPrefs();
    }, (v) => `${v}%`);

    this.renderColorPalette(p, HIGHLIGHTER_COLORS, this.state.highlighterColor, (hex) => {
      this.state.highlighterColor = hex;
      redrawPreview();
      this.sync();
      this.cb.onPersistToolPrefs();
    });

    const favRow = p.createDiv({ cls: "spen-pop-footer" });
    const addFav = favRow.createEl("button", { cls: "spen-pill-btn is-primary" });
    addFav.innerHTML = `${ICONS.star}<span>Add to favorites</span>`;
    addFav.addEventListener("click", () => {
      this.state.favorites.push({
        id: uid("fav"),
        tool: "highlighter",
        penType: "calligraphy",
        color: this.state.highlighterColor,
        size: this.state.highlighterSize,
        opacity: this.state.highlighterOpacity,
      });
      this.cb.onPersistToolPrefs();
      this.closePopover();
    });
  }

  private renderEraserPopover(): void {
    const p = this.popoverEl;
    p.createDiv({ cls: "spen-pop-title", text: "Eraser" });

    const seg = p.createDiv({ cls: "spen-segmented" });
    const strokeBtn = seg.createEl("button", {
      text: "Erase by stroke",
      cls: this.state.eraserMode === "stroke" ? "is-active" : "",
    });
    const areaBtn = seg.createEl("button", {
      text: "Erase by area",
      cls: this.state.eraserMode === "area" ? "is-active" : "",
    });

    strokeBtn.addEventListener("click", () => {
      this.state.eraserMode = "stroke";
      strokeBtn.addClass("is-active");
      areaBtn.removeClass("is-active");
    });
    areaBtn.addEventListener("click", () => {
      this.state.eraserMode = "area";
      areaBtn.addClass("is-active");
      strokeBtn.removeClass("is-active");
    });

    this.addSlider(p, "Size", this.state.eraserSize, 6, 64, 1, (v) => {
      this.state.eraserSize = v;
    }, (v) => `${v} px`);

    this.addToggleRow(
      p,
      ICONS.highlighter,
      "Erase highlighter only",
      this.state.eraserHighlighterOnly,
      (v) => {
        this.state.eraserHighlighterOnly = v;
      }
    );

    const footer = p.createDiv({ cls: "spen-pop-footer" });
    const clearBtn = footer.createEl("button", { cls: "spen-pill-btn is-danger" });
    clearBtn.innerHTML = `${ICONS.trash}<span>Erase all on page</span>`;
    clearBtn.addEventListener("click", () => {
      this.closePopover();
      this.cb.onClearPage();
    });
  }

  private renderLassoPopover(): void {
    const p = this.popoverEl;
    p.createDiv({ cls: "spen-pop-title", text: "Selection mode" });

    const seg = p.createDiv({ cls: "spen-segmented" });
    const freeBtn = seg.createEl("button", {
      text: "Lasso",
      cls: this.state.lassoMode === "freeform" ? "is-active" : "",
    });
    const rectBtn = seg.createEl("button", {
      text: "Rectangle",
      cls: this.state.lassoMode === "rect" ? "is-active" : "",
    });
    freeBtn.addEventListener("click", () => {
      this.state.lassoMode = "freeform";
      freeBtn.addClass("is-active");
      rectBtn.removeClass("is-active");
      this.sync();
    });
    rectBtn.addEventListener("click", () => {
      this.state.lassoMode = "rect";
      rectBtn.addClass("is-active");
      freeBtn.removeClass("is-active");
      this.sync();
    });
  }

  private renderFavoritesPopover(): void {
    const p = this.popoverEl;
    p.createDiv({ cls: "spen-pop-title", text: "Favorite pens" });

    if (this.state.favorites.length === 0) {
      p.createDiv({ cls: "spen-empty-hint", text: "No favorite pens yet. Open any pen or highlighter and tap Add to favorites." });
      return;
    }

    const grid = p.createDiv({ cls: "spen-fav-grid" });
    const render = () => {
      grid.empty();
      this.state.favorites.forEach((fav: PenPreset, idx: number) => {
        const chip = grid.createDiv({ cls: "spen-fav-chip" });
        const iconWrap = chip.createDiv({ cls: "spen-fav-icon" });
        iconWrap.innerHTML =
          fav.tool === "highlighter"
            ? `<span class="spen-hl-chip" style="background:${fav.color};opacity:${Math.max(0.45, fav.opacity)}"></span>`
            : penNibIcon(fav.penType, fav.color);
        chip.createDiv({
          cls: "spen-fav-meta",
          text: `${fav.size.toFixed(1)}`,
        });

        chip.addEventListener("click", () => {
          if (fav.tool === "highlighter") {
            this.state.activeTool = "highlighter";
            this.state.highlighterColor = fav.color;
            this.state.highlighterSize = fav.size;
            this.state.highlighterOpacity = fav.opacity;
          } else {
            this.state.activeTool = "pen";
            this.state.penType = fav.penType;
            this.state.penColor = fav.color;
            this.state.penSize = fav.size;
            this.state.penOpacity = fav.opacity;
          }
          this.state.readOnly = false;
          this.closePopover();
          this.sync();
          this.cb.onStateChange();
          this.cb.onPersistToolPrefs();
        });

        const del = chip.createEl("button", {
          cls: "spen-fav-del",
          attr: { title: "Remove favorite" },
        });
        del.innerHTML = ICONS.close;
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          this.state.favorites.splice(idx, 1);
          this.cb.onPersistToolPrefs();
          render();
        });
      });
    };
    render();
  }

  private renderInsertPopover(): void {
    const p = this.popoverEl;
    p.createDiv({ cls: "spen-pop-title", text: "Insert" });

    this.addMenuItem(p, ICONS.image, "Image", () => {
      this.closePopover();
      this.cb.onInsertImage();
    });
    this.addMenuItem(p, ICONS.pdf, "PDF pages (annotate)", () => {
      this.closePopover();
      this.cb.onImportPdf();
    });
    this.addMenuItem(p, ICONS.text, "Text box", () => {
      this.closePopover();
      this.cb.onAddTextBox();
    });
    this.addMenuItem(p, ICONS.addPage, "New page below", () => {
      this.closePopover();
      this.cb.onAddPage();
    });

    p.createDiv({ cls: "spen-pop-subtitle", text: "Sticky note" });
    const stickyRow = p.createDiv({ cls: "spen-swatch-row" });
    for (const c of STICKY_NOTE_COLORS) {
      const sw = stickyRow.createEl("button", {
        cls: "spen-color-swatch is-light-swatch",
        attr: { title: "Add sticky note" },
      });
      sw.style.background = c;
      sw.addEventListener("click", () => {
        this.closePopover();
        this.cb.onAddStickyNote(c);
      });
    }
  }

  private renderMorePopover(): void {
    const p = this.popoverEl;
    const doc = this.cb.getDocument();

    this.addMenuItem(p, ICONS.template, "Page template & color…", () => {
      this.openPopover = "templates";
      this.popoverEl.empty();
      this.renderTemplatesPopover();
      const rootRect = this.root.getBoundingClientRect();
      const curTop = parseFloat(this.popoverEl.style.top || "56");
      const popH = this.popoverEl.offsetHeight || 380;
      if (curTop + popH > rootRect.height - 14) {
        this.popoverEl.style.top = `${Math.max(52, Math.round(rootRect.height - popH - 14))}px`;
      }
    });

    this.addMenuItem(
      p,
      doc.scrollMode === "pages" ? ICONS.scrollInfinite : ICONS.scrollPages,
      doc.scrollMode === "pages" ? "Switch to infinite scroll" : "Switch to separate pages",
      () => {
        this.cb.onSetScrollMode(doc.scrollMode === "pages" ? "infinite" : "pages");
        this.closePopover();
      }
    );

    p.createDiv({ cls: "spen-pop-sep" });

    this.addToggleRow(p, ICONS.finger, "Finger drawing", this.state.fingerDrawing, (v) => {
      this.state.fingerDrawing = v;
      this.cb.onPersistToolPrefs();
    });
    this.addToggleRow(p, ICONS.shapes, "Hold to snap shapes", this.state.snapToShape, (v) => {
      this.state.snapToShape = v;
      this.cb.onPersistToolPrefs();
    });
    this.addToggleRow(p, ICONS.darkMode, "Adjust colors in dark mode", this.state.darkModeAdapt, (v) => {
      this.state.darkModeAdapt = v;
      this.cb.onStateChange();
      this.cb.onPersistToolPrefs();
    });

    p.createDiv({ cls: "spen-pop-sep" });
    p.createDiv({ cls: "spen-pop-subtitle", text: "Export" });
    this.addMenuItem(p, ICONS.export, "Export all pages as PDF", () => {
      this.closePopover();
      this.cb.onExportPdf();
    });
    this.addMenuItem(p, ICONS.image, "Export current page as PNG", () => {
      this.closePopover();
      this.cb.onExportPng();
    });
    this.addMenuItem(p, ICONS.copy, "Export current page as SVG", () => {
      this.closePopover();
      this.cb.onExportSvg();
    });
  }

  private renderTemplatesPopover(): void {
    const p = this.popoverEl;
    const doc = this.cb.getDocument();
    const curPage = doc.pages[this.cb.getCurrentPageIndex()] || doc.pages[0];
    const currentTpl = curPage.template || doc.defaultTemplate;
    const currentBg = curPage.bgColor || doc.defaultBgColor;

    let applyAll = true;
    p.createDiv({ cls: "spen-pop-title", text: "Template & paper" });

    const scopeSeg = p.createDiv({ cls: "spen-segmented" });
    const allBtn = scopeSeg.createEl("button", { text: "All pages", cls: "is-active" });
    const oneBtn = scopeSeg.createEl("button", { text: "This page" });
    allBtn.addEventListener("click", () => {
      applyAll = true;
      allBtn.addClass("is-active");
      oneBtn.removeClass("is-active");
    });
    oneBtn.addEventListener("click", () => {
      applyAll = false;
      oneBtn.addClass("is-active");
      allBtn.removeClass("is-active");
    });

    p.createDiv({ cls: "spen-pop-subtitle", text: "Paper color" });
    const colorRow = p.createDiv({ cls: "spen-swatch-row" });
    const refreshColors = () => {
      colorRow.empty();
      for (const pc of PAPER_COLORS) {
        const sw = colorRow.createEl("button", {
          cls: `spen-color-swatch ${pc.dark ? "" : "is-light-swatch"} ${
            currentBg.toLowerCase() === pc.hex.toLowerCase() ? "is-active" : ""
          }`,
          attr: { title: pc.label },
        });
        sw.style.background = pc.hex;
        sw.addEventListener("click", () => {
          this.cb.onSetPaperColor(pc.hex, applyAll);
          this.closePopover();
        });
      }
    };
    refreshColors();

    p.createDiv({ cls: "spen-pop-subtitle", text: "Template" });
    const grid = p.createDiv({ cls: "spen-tpl-grid" });
    for (const tpl of PAGE_TEMPLATES) {
      const card = grid.createEl("button", {
        cls: `spen-tpl-card ${currentTpl === tpl.id ? "is-active" : ""}`,
      });
      card.createDiv({ cls: `spen-tpl-thumb tpl-${tpl.id}` });
      card.createDiv({ cls: "spen-tpl-label", text: tpl.label });
      card.addEventListener("click", () => {
        this.cb.onSetTemplate(tpl.id, applyAll);
        this.closePopover();
      });
    }
  }

  private renderColorPalette(
    parent: HTMLElement,
    colors: string[],
    selected: string,
    onPick: (hex: string) => void
  ): void {
    const grid = parent.createDiv({ cls: "spen-swatch-row" });
    const draw = (cur: string) => {
      grid.empty();
      for (const hex of colors) {
        const btn = grid.createEl("button", {
          cls: `spen-color-swatch ${!isDarkColor(hex) ? "is-light-swatch" : ""} ${
            cur.toLowerCase() === hex.toLowerCase() ? "is-active" : ""
          }`,
          attr: { title: hex },
        });
        btn.style.background = hex;
        btn.addEventListener("click", () => {
          onPick(hex);
          draw(hex);
        });
      }
      // Custom color wheel input
      const pickerWrap = grid.createEl("label", {
        cls: "spen-color-picker-btn",
        attr: { title: "Custom color" },
      });
      pickerWrap.createSpan({ text: "+" });
      const input = pickerWrap.createEl("input", {
        attr: { type: "color", value: cur },
      });
      input.addEventListener("input", () => {
        onPick(input.value);
      });
    };
    draw(selected);
  }

  private addSlider(
    parent: HTMLElement,
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    format: (v: number) => string
  ): void {
    const row = parent.createDiv({ cls: "spen-slider-row" });
    const top = row.createDiv({ cls: "spen-slider-head" });
    top.createSpan({ text: label });
    const valEl = top.createSpan({ cls: "spen-slider-val", text: format(value) });
    const input = row.createEl("input", {
      cls: "spen-slider",
      attr: {
        type: "range",
        min: String(min),
        max: String(max),
        step: String(step),
        value: String(value),
      },
    });
    input.addEventListener("input", () => {
      const v = Number(input.value);
      valEl.setText(format(v));
      onChange(v);
    });
  }

  private addToggleRow(
    parent: HTMLElement,
    iconSvg: string,
    label: string,
    checked: boolean,
    onToggle: (v: boolean) => void
  ): void {
    const row = parent.createDiv({ cls: "spen-toggle-row" });
    const left = row.createDiv({ cls: "spen-toggle-left" });
    const ic = left.createSpan({ cls: "spen-menu-icon" });
    ic.innerHTML = iconSvg;
    left.createSpan({ text: label });

    const sw = row.createEl("button", {
      cls: `spen-switch ${checked ? "is-on" : ""}`,
      attr: { type: "button", role: "switch", "aria-checked": String(checked) },
    });
    sw.createSpan({ cls: "spen-switch-thumb" });
    row.addEventListener("click", () => {
      const next = !sw.hasClass("is-on");
      sw.toggleClass("is-on", next);
      sw.setAttr("aria-checked", String(next));
      onToggle(next);
    });
  }

  private addMenuItem(
    parent: HTMLElement,
    iconSvg: string,
    label: string,
    onClick: () => void
  ): void {
    const item = parent.createEl("button", { cls: "spen-menu-item" });
    const ic = item.createSpan({ cls: "spen-menu-icon" });
    ic.innerHTML = iconSvg;
    item.createSpan({ text: label });
    item.addEventListener("click", onClick);
  }
}
