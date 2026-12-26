import { Notice, TextFileView, TFile, WorkspaceLeaf } from "obsidian";
import { PAGE_PRESETS, SPEN_EXTENSION, VIEW_TYPE_SPEN, isDarkColor } from "./constants";
import {
  bboxContainsPoint,
  computeStrokeBBox,
  detectShape,
  distanceToRulerEdge,
  dist,
  getImageBBox,
  getStrokeBBox,
  getTextBoxBBox,
  hitTestStroke,
  mergeBBoxes,
  projectPointToRuler,
  segmentHitTestStroke,
  snapLineAngle,
  splitStrokeByCircle,
  strokeInPolygon,
  strokeInRect,
  transformPoint,
  transformStroke,
  uid,
} from "./geometry";
import { HistoryManager, cloneValue, makePageSnapshotCommand } from "./history";
import { exportDocumentToPdfBytes, exportPageToSvg, importPdfPages, renderPageToCanvas, canvasToBlob } from "./pdf-export";
import {
  drawRuler,
  drawSelectionOverlay,
  drawStroke,
  getEffectivePaperColor,
  renderFullPage,
} from "./renderer";
import { createEmptyPage, createNewDocument, deserializeDocument, serializeDocument } from "./storage";
import type {
  BBox,
  ImageItem,
  Page,
  PageTemplate,
  Point2D,
  RulerState,
  ScrollMode,
  SelectionState,
  SpenDocument,
  SpenSettings,
  Stroke,
  StrokePoint,
  TextBox,
  ToolState,
} from "./types";
import { PageSorterDrawer, SelectionActionBar, TextBoxEditor } from "./ui/overlays";
import { SpenToolbar } from "./ui/toolbar";

const PAGE_GAP = 28;
const TOP_MARGIN = 76;
const BOTTOM_MARGIN = 120;

export interface SpenViewHost {
  getSettings: () => SpenSettings;
  saveSettings: () => Promise<void>;
}

interface TouchTrack {
  id: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  time: number;
}

export class SpenNoteView extends TextFileView {
  private host: SpenViewHost;
  private doc: SpenDocument;
  private history = new HistoryManager(150);
  private toolState: ToolState;

  // DOM & Canvases
  private rootEl!: HTMLElement;
  private headerSlot!: HTMLElement;
  private viewportEl!: HTMLElement;
  private baseCanvas!: HTMLCanvasElement;
  private liveCanvas!: HTMLCanvasElement;
  private baseCtx!: CanvasRenderingContext2D;
  private liveCtx!: CanvasRenderingContext2D;
  private statusPill!: HTMLElement;
  private toolbar!: SpenToolbar;
  private sorter!: PageSorterDrawer;
  private selBar!: SelectionActionBar;
  private textEditor = new TextBoxEditor();

  // Camera
  private camX = 0;
  private camY = 0;
  private zoom = 1;
  private viewW = 800;
  private viewH = 600;
  private dpr = 1;
  private currentPageIdx = 0;

  // Render scheduling
  private baseDirty = true;
  private liveDirty = true;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private layoutVersion = 0;
  private saveTimer: number | null = null;
  private isDirty = false;
  private lastPenTime = 0;
  private hasFittedInitial = false;

  // Active interaction state
  private activeStroke: Stroke | null = null;
  private activeStrokePage = 0;
  private activeStrokePointerId: number | null = null;
  private activeRulerSnapSide: number | null = null;
  private activePredictedPts: StrokePoint[] = [];
  private shapeSnapTimer: number | null = null;
  private lastSnapCheckPt: Point2D | null = null;
  private snapFlashUntil = 0;
  private shapeSnappedCurrent = false;

  // Eraser gesture
  private erasingPointerId: number | null = null;
  private eraserPageIdx = 0;
  private eraserLastPt: Point2D | null = null;
  private eraserBeforePage: Page | null = null;
  private eraserMutated = false;

  // Lasso / Selection
  private selection: SelectionState | null = null;
  private lassoPointerId: number | null = null;
  private lassoPageIdx = 0;
  private lassoPath: Point2D[] = [];
  private lassoStartPt: Point2D | null = null;
  private transformMode: "none" | "move" | "scale" | "rotate" = "none";
  private transformStartWorld: Point2D | null = null;
  private transformBeforeSnap: {
    strokes: Stroke[];
    textBoxes: TextBox[];
    images: ImageItem[];
    bbox: BBox;
  } | null = null;
  private transformCorner: number = -1;
  private transformCurAngle = 0;

  // Hover cursor & S Pen barrel button state
  private hoverPos: { x: number; y: number; visible: boolean } = { x: 0, y: 0, visible: false };
  private barrelHeld = false;
  private penContactDown = false;
  private lastPenUpTime = 0;
  private syntheticEraseActive = false;

  // Ruler
  private ruler: RulerState = { visible: false, x: 420, y: 380, angle: 0, length: 420 };
  private rulerDragMode: "none" | "move" | "rotate-left" | "rotate-right" = "none";
  private rulerDragPointerId: number | null = null;
  private rulerDragOffset = { x: 0, y: 0 };

  // Multi-touch pan / pinch / 2-finger undo / 3-finger redo
  private touches = new Map<number, TouchTrack>();
  private maxTouchesInGesture = 0;
  private gestureMoved = false;
  private gestureStartTime = 0;
  private lastPinchDist = 0;
  private lastPinchMid: Point2D | null = null;
  private mousePanPointerId: number | null = null;
  private mousePanLast: Point2D | null = null;
  private spacePressed = false;

  private visibilityHandler: () => void;
  private keyDownHandler: (e: KeyboardEvent) => void;
  private keyUpHandler: (e: KeyboardEvent) => void;

  constructor(leaf: WorkspaceLeaf, host: SpenViewHost) {
    super(leaf);
    this.host = host;
    const s = host.getSettings();
    this.doc = createNewDocument("Untitled Note", s);
    this.toolState = {
      activeTool: "pen",
      penType: s.defaultPenType,
      penColor: s.defaultPenColor,
      penSize: s.defaultPenSize,
      penOpacity: 1,
      highlighterColor: "#FFE600",
      highlighterSize: 22,
      highlighterOpacity: 0.42,
      highlighterStraight: false,
      eraserMode: "stroke",
      eraserSize: 18,
      eraserHighlighterOnly: false,
      lassoMode: "freeform",
      textSize: 18,
      textColor: "#111827",
      textBold: false,
      textItalic: false,
      quickColors: [...s.quickColors],
      favorites: cloneValue(s.favorites),
      snapToShape: s.snapToShape,
      fingerDrawing: s.fingerDrawingDefault,
      readOnly: false,
      canvasLocked: false,
      darkModeAdapt: s.darkModeAdapt,
      toolbarDock: s.toolbarDock,
      toolbarCollapsed: false,
      floatingPos: s.floatingPos ? { ...s.floatingPos } : null,
    };

    this.visibilityHandler = () => {
      if (document.hidden && this.isDirty) {
        void this.flushSave();
      }
    };

    this.keyDownHandler = (e) => this.handleKeyDown(e);
    this.keyUpHandler = (e) => {
      if (e.code === "Space") this.spacePressed = false;
    };
  }

  getViewType(): string {
    return VIEW_TYPE_SPEN;
  }

  getDisplayText(): string {
    return this.file ? this.file.basename : this.doc.title;
  }

  getIcon(): string {
    return "pen-tool";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("spen-view-host");

    this.rootEl = this.contentEl.createDiv({ cls: "spen-root" });
    this.headerSlot = this.rootEl.createDiv({ cls: "spen-header-slot" });
    this.viewportEl = this.rootEl.createDiv({ cls: "spen-viewport" });

    this.baseCanvas = this.viewportEl.createEl("canvas", { cls: "spen-canvas spen-base-canvas" });
    this.liveCanvas = this.viewportEl.createEl("canvas", { cls: "spen-canvas spen-live-canvas" });
    this.baseCtx = this.baseCanvas.getContext("2d")!;
    this.liveCtx = this.liveCanvas.getContext("2d")!;

    this.statusPill = this.rootEl.createDiv({ cls: "spen-status-pill" });
    this.statusPill.addEventListener("click", () => {
      if (this.toolState.canvasLocked) return;
      this.fitWidth();
    });

    this.toolbar = new SpenToolbar(this.rootEl, this.toolState, {
      onStateChange: () => {
        if (this.toolState.canvasLocked) {
          this.cancelActiveStroke();
          this.clearSelection();
          this.textEditor.close();
          this.hoverPos.visible = false;
        }
        this.clearSelectionIfNeeded();
        this.updateCursorStyle();
        this.updateStatusPill();
        this.markBaseDirty();
        this.markLiveDirty();
        this.toolbar.sync();
      },
      onUndo: () => this.undo(),
      onRedo: () => this.redo(),
      onToggleRuler: () => {
        this.ruler.visible = !this.ruler.visible;
        if (this.ruler.visible) {
          this.ruler.x = this.viewW / 2;
          this.ruler.y = this.viewH / 2;
          this.ruler.length = Math.min(540, Math.max(280, this.viewW * 0.62));
        }
        this.markLiveDirty();
      },
      isRulerVisible: () => this.ruler.visible,
      onTogglePageSorter: () => {
        this.sorter.toggle(this.doc, this.currentPageIdx);
      },
      onInsertImage: () => this.pickAndInsertImage(),
      onImportPdf: () => this.pickAndImportPdf(),
      onAddTextBox: () => this.createTextBoxAtCenter(),
      onAddStickyNote: (bg) => this.createStickyNoteAtCenter(bg),
      onAddPage: () => this.addPageAfter(this.currentPageIdx),
      onClearPage: () => this.clearCurrentPage(),
      onSetTemplate: (tpl, all) => this.setTemplate(tpl, all),
      onSetPaperColor: (hex, all) => this.setPaperColor(hex, all),
      onSetScrollMode: (mode) => this.setScrollMode(mode),
      onExportPng: () => void this.exportCurrentPagePng(),
      onExportPdf: () => void this.exportAllPagesPdf(),
      onExportSvg: () => void this.exportCurrentPageSvg(),
      onPersistToolPrefs: () => void this.persistToolPrefs(),
      getDocument: () => this.doc,
      getCurrentPageIndex: () => this.currentPageIdx,
      getCanUndo: () => this.history.canUndo(),
      getCanRedo: () => this.history.canRedo(),
      isDarkUi: () => this.isDarkUi(),
      onTitleChange: (title) => void this.renameNote(title),
    });

    this.sorter = new PageSorterDrawer(this.rootEl, {
      onJumpToPage: (idx) => this.scrollToPage(idx),
      onAddPage: () => this.addPageAfter(this.doc.pages.length - 1),
      onDuplicatePage: (idx) => this.duplicatePage(idx),
      onMovePage: (from, to) => this.movePage(from, to),
      onDeletePage: (idx) => this.deletePage(idx),
      onClose: () => {},
      getDarkUi: () => this.isDarkUi(),
      getDarkAdapt: () => this.toolState.darkModeAdapt,
    });

    this.selBar = new SelectionActionBar(this.rootEl, {
      onColorChange: (hex) => this.recolorSelection(hex),
      onThicknessDelta: (delta) => this.resizeSelectionStrokeWidth(delta),
      onDuplicate: () => this.duplicateSelection(),
      onDelete: () => this.deleteSelection(),
    });

    this.wirePointerEvents();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.viewportEl);
    this.handleResize();

    document.addEventListener("visibilitychange", this.visibilityHandler);
    window.addEventListener("keydown", this.keyDownHandler);
    window.addEventListener("keyup", this.keyUpHandler);

    this.startRafLoop();
    this.updateStatusPill();
    this.updateCursorStyle();
  }

  async onClose(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.isDirty) {
      await this.flushSave();
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.clearSnapTimer();
    this.resizeObserver?.disconnect();
    this.textEditor.close();
    this.toolbar?.destroy();
    this.sorter?.destroy();
    this.selBar?.destroy();
    document.removeEventListener("visibilitychange", this.visibilityHandler);
    window.removeEventListener("keydown", this.keyDownHandler);
    window.removeEventListener("keyup", this.keyUpHandler);
  }

  getViewData(): string {
    return serializeDocument(this.doc);
  }

  setViewData(data: string, clear: boolean): void {
    const title = this.file ? this.file.basename : "Untitled Note";
    try {
      this.doc = deserializeDocument(data, title);
    } catch (err) {
      console.error("[S Pen Notes] Failed to parse .spen file:", err);
      new Notice("Could not parse S Pen note file; starting blank view.");
      this.doc = createNewDocument(title, this.host.getSettings());
    }
    if (clear) {
      this.history.clear();
      this.selection = null;
      this.selBar?.hide();
      this.hasFittedInitial = false;
    }
    this.currentPageIdx = Math.min(this.currentPageIdx, Math.max(0, this.doc.pages.length - 1));
    this.toolbar?.setTitle(this.file ? this.file.basename : this.doc.title);
    this.toolbar?.sync();
    if (this.sorter?.isOpen()) {
      this.sorter.render(this.doc, this.currentPageIdx);
    }
    if (!this.hasFittedInitial && this.viewW > 50) {
      this.fitWidth();
      this.hasFittedInitial = true;
    }
    this.markBaseDirty();
    this.markLiveDirty();
    this.updateStatusPill();
  }

  clear(): void {
    this.history.clear();
    this.selection = null;
    this.selBar?.hide();
    this.isDirty = false;
  }

  private async persistToolPrefs(): Promise<void> {
    const s = this.host.getSettings();
    s.defaultPenType = this.toolState.penType;
    s.defaultPenColor = this.toolState.penColor;
    s.defaultPenSize = this.toolState.penSize;
    s.fingerDrawingDefault = this.toolState.fingerDrawing;
    s.snapToShape = this.toolState.snapToShape;
    s.darkModeAdapt = this.toolState.darkModeAdapt;
    s.favorites = cloneValue(this.toolState.favorites);
    s.quickColors = [...this.toolState.quickColors];
    s.toolbarDock = this.toolState.toolbarDock;
    s.floatingPos = this.toolState.floatingPos ? { ...this.toolState.floatingPos } : null;
    await this.host.saveSettings();
  }

  private isDarkUi(): boolean {
    return document.body.classList.contains("theme-dark");
  }

  private scheduleSave(): void {
    this.isDirty = true;
    this.updateStatusPill();
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    const delay = Math.max(250, this.host.getSettings().autoSaveMs || 600);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.flushSave();
    }, delay);
  }

  private async flushSave(): Promise<void> {
    if (!this.file || !this.isDirty) return;
    this.isDirty = false;
    this.data = this.getViewData();
    await this.save();
    this.updateStatusPill();
  }

  private async renameNote(newTitle: string): Promise<void> {
    this.doc.title = newTitle;
    if (this.file) {
      const folder = this.file.parent?.path || "";
      const safe = newTitle.replace(/[\\/:*?"<>|]/g, "-").trim();
      if (safe && safe !== this.file.basename) {
        const nextPath = folder && folder !== "/" ? `${folder}/${safe}.${SPEN_EXTENSION}` : `${safe}.${SPEN_EXTENSION}`;
        try {
          await this.app.fileManager.renameFile(this.file, nextPath);
        } catch (err) {
          new Notice(`Could not rename note: ${(err as Error).message}`);
        }
      }
    }
    this.scheduleSave();
  }

  // ---- Layout & Coordinate Transforms (Single Source of Truth) ----

  private getPageTops(): number[] {
    const tops: number[] = [];
    let y = 0;
    for (let i = 0; i < this.doc.pages.length; i++) {
      tops.push(y);
      y += this.doc.pages[i].height + (this.doc.scrollMode === "pages" ? PAGE_GAP : 0);
    }
    return tops;
  }

  private getTotalContentHeight(): number {
    const tops = this.getPageTops();
    const last = this.doc.pages.length - 1;
    if (last < 0) return 0;
    return tops[last] + this.doc.pages[last].height;
  }

  private screenToWorld(sx: number, sy: number): Point2D {
    return {
      x: (sx - this.viewW / 2) / this.zoom + this.camX,
      y: sy / this.zoom + this.camY,
    };
  }

  private worldToScreen(wx: number, wy: number): Point2D {
    return {
      x: (wx - this.camX) * this.zoom + this.viewW / 2,
      y: (wy - this.camY) * this.zoom,
    };
  }

  private pageToWorld(pageIndex: number, px: number, py: number): Point2D {
    const page = this.doc.pages[pageIndex];
    const tops = this.getPageTops();
    return { x: px - page.width / 2, y: (tops[pageIndex] || 0) + py };
  }

  private worldToPage(wx: number, wy: number): { pageIndex: number; x: number; y: number } {
    const tops = this.getPageTops();
    let idx = 0;
    for (let i = 0; i < this.doc.pages.length; i++) {
      const top = tops[i];
      const bot = top + this.doc.pages[i].height;
      if (wy >= top && wy <= bot) {
        idx = i;
        break;
      }
      if (wy > bot) {
        idx = i;
      }
    }
    const page = this.doc.pages[idx];
    return {
      pageIndex: idx,
      x: wx + page.width / 2,
      y: wy - tops[idx],
    };
  }

  private clampCamera(): void {
    const totalH = this.getTotalContentHeight();
    const minY = -TOP_MARGIN / this.zoom;
    const maxY = Math.max(minY, totalH - this.viewH / this.zoom + BOTTOM_MARGIN / this.zoom);
    this.camY = Math.max(minY, Math.min(maxY, this.camY));

    const maxW = Math.max(...this.doc.pages.map((p) => p.width), 800);
    const maxPanX = Math.max(120, maxW * 0.55);
    this.camX = Math.max(-maxPanX, Math.min(maxPanX, this.camX));

    // Track current visible page index at viewport center
    const centerWorldY = this.camY + (this.viewH * 0.42) / this.zoom;
    const hit = this.worldToPage(this.camX, centerWorldY);
    if (hit.pageIndex !== this.currentPageIdx) {
      this.currentPageIdx = hit.pageIndex;
      this.updateStatusPill();
    }
  }

  private fitWidth(): void {
    const page = this.doc.pages[this.currentPageIdx] || this.doc.pages[0];
    if (!page || this.viewW < 60) return;
    const pad = this.viewW < 600 ? 16 : 56;
    const targetZoom = (this.viewW - pad) / page.width;
    this.zoom = Math.max(0.45, Math.min(1.65, targetZoom));
    this.camX = 0;
    this.clampCamera();
    this.markBaseDirty();
    this.markLiveDirty();
    this.updateStatusPill();
  }

  private handleResize(): void {
    const rect = this.viewportEl.getBoundingClientRect();
    this.viewW = Math.max(100, Math.round(rect.width));
    this.viewH = Math.max(100, Math.round(rect.height));
    this.dpr = Math.min(2.5, window.devicePixelRatio || 1);

    const pw = Math.round(this.viewW * this.dpr);
    const ph = Math.round(this.viewH * this.dpr);
    if (this.baseCanvas.width !== pw || this.baseCanvas.height !== ph) {
      this.baseCanvas.width = pw;
      this.baseCanvas.height = ph;
      this.liveCanvas.width = pw;
      this.liveCanvas.height = ph;
    }

    if (!this.hasFittedInitial && this.viewW > 50) {
      this.fitWidth();
      this.hasFittedInitial = true;
    }
    this.toolbar?.applyDockPosition();
    this.markBaseDirty();
    this.markLiveDirty();
  }

  private markBaseDirty(): void {
    this.baseDirty = true;
  }

  private markLiveDirty(): void {
    this.liveDirty = true;
  }

  private startRafLoop(): void {
    const tick = () => {
      if (this.baseDirty) {
        this.baseDirty = false;
        this.renderBase();
      }
      if (this.liveDirty || performance.now() < this.snapFlashUntil) {
        this.liveDirty = false;
        this.renderLive();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  // ---- Multi-Layer Rendering ----

  private renderBase(): void {
    const ctx = this.baseCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewW, this.viewH);

    // Background desk surface matching One UI light/dark
    const darkUi = this.isDarkUi();
    ctx.fillStyle = darkUi ? "#111216" : "#E5E7EB";
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    const tops = this.getPageTops();
    const viewTop = this.camY - 40 / this.zoom;
    const viewBot = this.camY + (this.viewH + 40) / this.zoom;

    ctx.save();
    ctx.translate(this.viewW / 2, 0);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.camX, -this.camY);

    for (let i = 0; i < this.doc.pages.length; i++) {
      const page = this.doc.pages[i];
      const top = tops[i];
      const bot = top + page.height;
      if (bot < viewTop || top > viewBot) continue;

      const px = -page.width / 2;

      // Subtle Samsung Notes page drop shadow
      ctx.save();
      ctx.shadowColor = darkUi ? "rgba(0,0,0,0.55)" : "rgba(15,23,42,0.16)";
      ctx.shadowBlur = 18 / this.zoom;
      ctx.shadowOffsetY = 5 / this.zoom;
      const effBg = getEffectivePaperColor(page, this.doc.defaultBgColor, darkUi, this.toolState.darkModeAdapt);
      ctx.fillStyle = effBg;
      ctx.beginPath();
      ctx.roundRect(px, top, page.width, page.height, this.doc.scrollMode === "pages" ? 8 : 0);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(px, top);
      ctx.beginPath();
      ctx.roundRect(0, 0, page.width, page.height, this.doc.scrollMode === "pages" ? 8 : 0);
      ctx.clip();

      renderFullPage(ctx, page, this.doc.defaultTemplate, this.doc.defaultBgColor, {
        darkModeUi: darkUi,
        darkModeAdapt: this.toolState.darkModeAdapt,
        onImageLoad: () => this.markBaseDirty(),
      });
      ctx.restore();

      // Tiny page number badge under each page in pages mode
      if (this.doc.scrollMode === "pages" && this.doc.pages.length > 1) {
        ctx.save();
        ctx.fillStyle = darkUi ? "rgba(255,255,255,0.35)" : "rgba(71,85,105,0.55)";
        ctx.font = `600 ${Math.max(10, 12 / this.zoom)}px system-ui, sans-serif`;
        ctx.textAlign = "right";
        ctx.fillText(`${i + 1} / ${this.doc.pages.length}`, px + page.width - 8, bot + 18 / this.zoom);
        ctx.restore();
      }
    }

    ctx.restore();

    // Update floating selection bar position whenever camera changes
    this.syncSelectionBarPosition();
  }

  private renderLive(): void {
    const ctx = this.liveCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewW, this.viewH);

    const darkUi = this.isDarkUi();

    ctx.save();
    ctx.translate(this.viewW / 2, 0);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.camX, -this.camY);

    // 1) Active in-progress stroke + predicted low-latency tail
    if (this.activeStroke) {
      const page = this.doc.pages[this.activeStrokePage];
      if (page) {
        const tops = this.getPageTops();
        const effBg = getEffectivePaperColor(page, this.doc.defaultBgColor, darkUi, this.toolState.darkModeAdapt);
        ctx.save();
        ctx.translate(-page.width / 2, tops[this.activeStrokePage]);

        const strokeToDraw: Stroke =
          this.activePredictedPts.length > 0 && !this.activeStroke.shape && !this.activeStroke.straight
            ? {
                ...this.activeStroke,
                points: [...this.activeStroke.points, ...this.activePredictedPts],
              }
            : this.activeStroke;

        drawStroke(ctx, strokeToDraw, effBg, this.toolState.darkModeAdapt);

        // Micro snap confirmation glow!
        if (performance.now() < this.snapFlashUntil && this.activeStroke.shape) {
          ctx.save();
          ctx.globalAlpha = 0.25;
          drawStroke(ctx, { ...this.activeStroke, size: this.activeStroke.size + 6 }, effBg, this.toolState.darkModeAdapt);
          ctx.restore();
        }
        ctx.restore();
      }
    }

    // 2) Active lasso / rectangle selection drag outline
    if (this.lassoPointerId !== null) {
      const page = this.doc.pages[this.lassoPageIdx];
      const tops = this.getPageTops();
      ctx.save();
      ctx.translate(-page.width / 2, tops[this.lassoPageIdx]);
      ctx.strokeStyle = "#3B82F6";
      ctx.fillStyle = "rgba(59, 130, 246, 0.08)";
      ctx.lineWidth = 1.8 / this.zoom;
      ctx.setLineDash([6 / this.zoom, 4 / this.zoom]);

      if (this.toolState.lassoMode === "rect" && this.lassoStartPt && this.lassoPath.length > 0) {
        const end = this.lassoPath[this.lassoPath.length - 1];
        const x = Math.min(this.lassoStartPt.x, end.x);
        const y = Math.min(this.lassoStartPt.y, end.y);
        const w = Math.abs(end.x - this.lassoStartPt.x);
        const h = Math.abs(end.y - this.lassoStartPt.y);
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.fill();
        ctx.stroke();
      } else if (this.lassoPath.length > 1) {
        ctx.beginPath();
        ctx.moveTo(this.lassoPath[0].x, this.lassoPath[0].y);
        for (let i = 1; i < this.lassoPath.length; i++) {
          ctx.lineTo(this.lassoPath[i].x, this.lassoPath[i].y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3) Active selection bounding box & handles
    if (this.selection) {
      const page = this.doc.pages[this.selection.pageIndex];
      const tops = this.getPageTops();
      ctx.save();
      ctx.translate(-page.width / 2, tops[this.selection.pageIndex]);
      drawSelectionOverlay(ctx, this.selection, this.zoom);
      ctx.restore();
    }

    ctx.restore();

    // 4) Screen-space Ruler overlay
    if (this.ruler.visible) {
      drawRuler(ctx, this.ruler, darkUi);
    }

    // 5) Crisp S Pen Hover Cursor (exact Samsung Notes preview dot/ring under nib!)
    if (
      this.host.getSettings().showHoverCursor &&
      this.hoverPos.visible &&
      !this.toolState.readOnly &&
      !this.toolState.canvasLocked &&
      !this.activeStroke
    ) {
      ctx.save();
      const { x, y } = this.hoverPos;
      const spenAction = this.host.getSettings().spenButtonAction;
      const effectiveHoverTool =
        this.barrelHeld && spenAction !== "none" ? spenAction : this.toolState.activeTool;

      if (effectiveHoverTool === "eraser") {
        const r = this.toolState.eraserSize * this.zoom;
        ctx.strokeStyle = this.barrelHeld
          ? "#2563EB"
          : darkUi
            ? "rgba(255,255,255,0.75)"
            : "rgba(15,23,42,0.55)";
        ctx.fillStyle = this.barrelHeld
          ? "rgba(37,99,235,0.12)"
          : darkUi
            ? "rgba(255,255,255,0.08)"
            : "rgba(15,23,42,0.06)";
        ctx.lineWidth = this.barrelHeld ? 1.8 : 1.4;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(4, r), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (effectiveHoverTool === "pen") {
        const r = Math.max(2.5, (this.toolState.penSize * this.zoom) / 2);
        ctx.fillStyle = this.toolState.penColor;
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (effectiveHoverTool === "highlighter") {
        const h = Math.max(8, this.toolState.highlighterSize * this.zoom);
        ctx.fillStyle = this.toolState.highlighterColor;
        ctx.globalAlpha = 0.45;
        ctx.fillRect(x - h * 0.25, y - h * 0.5, h * 0.5, h);
      }
      ctx.restore();
    }
  }

  // ---- Pointer / S Pen / Multi-Touch Engine ----

  private wirePointerEvents(): void {
    const el = this.liveCanvas;

    const getLocal = (e: PointerEvent | WheelEvent): Point2D => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const BARREL_MASK = 2 | 32 | 64; // secondary (2), stylus primary (32), stylus secondary (64)
    const isBarrelEvent = (e: PointerEvent): boolean => {
      if (e.pointerType === "eraser") return true;
      if (e.pointerType !== "pen") return false;
      return e.button === 5 || e.button === 2 || (e.buttons & BARREL_MASK) !== 0;
    };
    const isBarrelActive = (e: PointerEvent): boolean => {
      const action = this.host.getSettings().spenButtonAction;
      if (action === "none") return false;
      return isBarrelEvent(e) || (e.pointerType === "pen" && this.barrelHeld);
    };

    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("auxclick", (e) => e.preventDefault());

    el.addEventListener("pointerdown", (e: PointerEvent) => {
      const loc = getLocal(e);
      const isPen = e.pointerType === "pen" || e.pointerType === "eraser";
      const isTouch = e.pointerType === "touch";
      const now = performance.now();

      if (isPen) {
        e.preventDefault();
        this.lastPenTime = now;
        this.penContactDown = true;
        // If we were erasing via Samsung WebView's hover-button path, finalize it cleanly first
        if (this.syntheticEraseActive) {
          this.syntheticEraseActive = false;
          this.finishErase();
        }
        const evBarrel = isBarrelEvent(e);
        if (evBarrel) this.barrelHeld = true;
      }

      // Close open popovers smoothly when writing starts
      this.toolbar.closePopover();

      // 0) Canvas Lock mode: ONLY allow two-finger pan & pinch zoom!
      if (this.toolState.canvasLocked) {
        if (isTouch) {
          this.touches.set(e.pointerId, {
            id: e.pointerId,
            startX: loc.x,
            startY: loc.y,
            x: loc.x,
            y: loc.y,
            time: now,
          });
          this.maxTouchesInGesture = Math.max(this.maxTouchesInGesture, this.touches.size);
          if (this.touches.size === 1) {
            this.gestureMoved = false;
            this.gestureStartTime = now;
          }
          if (this.touches.size >= 2) {
            this.initPinch();
          }
          el.setPointerCapture(e.pointerId);
        }
        return;
      }

      // 1) Ruler hit test (any pointer can drag/rotate ruler!)
      if (this.ruler.visible && !isTouch) {
        const hit = this.hitTestRuler(loc);
        if (hit !== "none") {
          this.rulerDragMode = hit;
          this.rulerDragPointerId = e.pointerId;
          this.rulerDragOffset = { x: loc.x - this.ruler.x, y: loc.y - this.ruler.y };
          el.setPointerCapture(e.pointerId);
          return;
        }
      }

      // 2) Touch handling (pan / pinch / 2-finger undo / 3-finger redo OR finger drawing)
      if (isTouch) {
        // Palm rejection: ignore stray touches near/after S Pen contact
        if (!this.toolState.fingerDrawing && now - this.lastPenTime < 380) {
          return;
        }

        // If finger drawing is ON and single touch (and not readOnly/pan), fall through to drawing unless a 2nd finger lands!
        const shouldTouchDraw =
          this.toolState.fingerDrawing &&
          !this.toolState.readOnly &&
          this.toolState.activeTool !== "pan" &&
          this.touches.size === 0;

        this.touches.set(e.pointerId, {
          id: e.pointerId,
          startX: loc.x,
          startY: loc.y,
          x: loc.x,
          y: loc.y,
          time: now,
        });
        this.maxTouchesInGesture = Math.max(this.maxTouchesInGesture, this.touches.size);
        if (this.touches.size === 1) {
          this.gestureMoved = false;
          this.gestureStartTime = now;
        }

        if (this.touches.size >= 2) {
          // Cancel any accidental finger stroke when pinching!
          if (this.activeStroke && this.activeStrokePointerId !== null) {
            this.cancelActiveStroke();
          }
          this.initPinch();
          el.setPointerCapture(e.pointerId);
          return;
        }

        if (!shouldTouchDraw) {
          el.setPointerCapture(e.pointerId);
          return;
        }
      }

      // 3) Desktop middle button / Space+drag / Hand tool => pan
      if (
        (!isPen && !isTouch && (e.button === 1 || this.spacePressed)) ||
        this.toolState.activeTool === "pan" ||
        this.toolState.readOnly
      ) {
        this.mousePanPointerId = e.pointerId;
        this.mousePanLast = loc;
        el.setPointerCapture(e.pointerId);
        return;
      }

      // 4) Determine effective tool (supports S Pen side button quick-eraser/lasso!)
      const barrel = isBarrelActive(e);
      let tool = this.toolState.activeTool;
      if (barrel) {
        tool = this.host.getSettings().spenButtonAction === "lasso" ? "lasso" : "eraser";
      }

      el.setPointerCapture(e.pointerId);
      const world = this.screenToWorld(loc.x, loc.y);
      const pageHit = this.worldToPage(world.x, world.y);

      if (tool === "pen" || tool === "highlighter") {
        this.clearSelection();
        this.beginStroke(e, loc, pageHit.pageIndex, pageHit.x, pageHit.y, tool);
      } else if (tool === "eraser") {
        this.clearSelection();
        this.beginErase(e.pointerId, pageHit.pageIndex, { x: pageHit.x, y: pageHit.y });
      } else if (tool === "lasso") {
        this.beginLassoOrTransform(e.pointerId, world, pageHit.pageIndex, { x: pageHit.x, y: pageHit.y });
      } else if (tool === "text") {
        this.clearSelection();
        this.handleTextTap(pageHit.pageIndex, pageHit.x, pageHit.y);
      }
    });

    el.addEventListener("pointermove", (e: PointerEvent) => {
      const loc = getLocal(e);
      const isPen = e.pointerType === "pen" || e.pointerType === "eraser";
      if (isPen) {
        const now = performance.now();
        const explicitBarrel =
          e.pointerType === "eraser" ||
          (e.buttons & BARREL_MASK) !== 0 ||
          e.button === 2 ||
          e.button === 5;
        // Samsung Galaxy Tab + Android WebView quirk: holding the S Pen side button
        // sends `pointermove` with `buttons === 1, pressure === 0` and omits `pointerdown`.
        const samsungBarrel =
          !this.penContactDown &&
          e.pointerType === "pen" &&
          (e.buttons & 1) !== 0 &&
          e.pressure === 0 &&
          now - this.lastPenUpTime > 120;
        const nextBarrel = explicitBarrel || samsungBarrel;
        const barrelChanged = nextBarrel !== this.barrelHeld;
        this.barrelHeld = nextBarrel;
        if (barrelChanged) this.markLiveDirty();

        const spenAction = this.host.getSettings().spenButtonAction;
        const canBarrelErase =
          spenAction === "eraser" &&
          !this.toolState.canvasLocked &&
          !this.toolState.readOnly;

        // Mid-stroke S Pen side button press: cancel partial ink and switch straight to eraser!
        if (
          explicitBarrel &&
          this.activeStroke &&
          this.activeStrokePointerId === e.pointerId &&
          canBarrelErase
        ) {
          const w = this.screenToWorld(loc.x, loc.y);
          const ph = this.worldToPage(w.x, w.y);
          this.cancelActiveStroke();
          this.beginErase(e.pointerId, ph.pageIndex, { x: ph.x, y: ph.y });
          this.hoverPos = { x: loc.x, y: loc.y, visible: true };
          this.markLiveDirty();
          return;
        }

        // Samsung WebView dropped-pointerdown path: erase seamlessly while side button is held!
        if (samsungBarrel && canBarrelErase) {
          const w = this.screenToWorld(loc.x, loc.y);
          const ph = this.worldToPage(w.x, w.y);
          if (!this.syntheticEraseActive) {
            this.syntheticEraseActive = true;
            this.clearSelection();
            this.beginErase(e.pointerId, ph.pageIndex, { x: ph.x, y: ph.y });
          } else {
            this.continueErase({ x: ph.x, y: ph.y });
          }
          this.lastPenTime = now;
          this.hoverPos = { x: loc.x, y: loc.y, visible: true };
          this.markLiveDirty();
          return;
        }

        // Released side button after synthetic erase -> commit as one undoable step!
        if (this.syntheticEraseActive && !samsungBarrel) {
          this.syntheticEraseActive = false;
          this.finishErase();
        }
      }

      if (isPen && !this.toolState.canvasLocked) {
        this.lastPenTime = performance.now();
        this.hoverPos = { x: loc.x, y: loc.y, visible: true };
        if (!this.activeStroke) this.markLiveDirty();
      } else if (e.pointerType === "mouse" && this.toolState.activeTool === "eraser" && !this.toolState.canvasLocked) {
        this.hoverPos = { x: loc.x, y: loc.y, visible: true };
        this.markLiveDirty();
      }

      // 1) Ruler dragging
      if (this.rulerDragPointerId === e.pointerId && this.rulerDragMode !== "none") {
        if (this.rulerDragMode === "move") {
          this.ruler.x = loc.x - this.rulerDragOffset.x;
          this.ruler.y = loc.y - this.rulerDragOffset.y;
        } else {
          const ang = Math.atan2(loc.y - this.ruler.y, loc.x - this.ruler.x);
          const raw = this.rulerDragMode === "rotate-left" ? ang + Math.PI : ang;
          // Gentle magnetic snap to 0°, 45°, 90°, 180°
          const deg = (raw * 180) / Math.PI;
          const nearest = Math.round(deg / 45) * 45;
          this.ruler.angle = Math.abs(deg - nearest) < 3.5 ? (nearest * Math.PI) / 180 : raw;
        }
        this.markLiveDirty();
        return;
      }

      // 2) Active drawing stroke (coalesced hardware samples only — zero overshoot/jump on release!)
      if (this.activeStroke && this.activeStrokePointerId === e.pointerId) {
        const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
        for (const ce of events.length > 0 ? events : [e]) {
          const cloc = getLocal(ce);
          this.appendStrokeSample(cloc, ce.pressure, ce.tiltX, ce.tiltY, ce.timeStamp);
        }
        this.activePredictedPts = [];
        this.markLiveDirty();
        return;
      }

      // 3) Erasing
      if (this.erasingPointerId === e.pointerId) {
        const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
        for (const ce of events.length > 0 ? events : [e]) {
          const cloc = getLocal(ce);
          const cw = this.screenToWorld(cloc.x, cloc.y);
          const cp = this.worldToPage(cw.x, cw.y);
          this.continueErase({ x: cp.x, y: cp.y });
        }
        this.hoverPos = { x: loc.x, y: loc.y, visible: true };
        this.markLiveDirty();
        return;
      }

      // 4) Lasso or selection transform
      if (this.lassoPointerId === e.pointerId) {
        const world = this.screenToWorld(loc.x, loc.y);
        const page = this.doc.pages[this.lassoPageIdx];
        const tops = this.getPageTops();
        const pt = { x: world.x + page.width / 2, y: world.y - tops[this.lassoPageIdx] };
        this.continueLassoOrTransform(pt);
        return;
      }

      // 5) Touch pan / pinch
      if (e.pointerType === "touch" && this.touches.has(e.pointerId)) {
        const track = this.touches.get(e.pointerId)!;
        const dx = loc.x - track.x;
        const dy = loc.y - track.y;
        track.x = loc.x;
        track.y = loc.y;
        if (Math.hypot(loc.x - track.startX, loc.y - track.startY) > 10) {
          this.gestureMoved = true;
        }

        if (this.touches.size === 1) {
          // When canvas is locked, ignore single-finger movement!
          if (!this.toolState.canvasLocked) {
            this.camX -= dx / this.zoom;
            this.camY -= dy / this.zoom;
            this.clampCamera();
            this.markBaseDirty();
            this.markLiveDirty();
          }
        } else if (this.touches.size >= 2) {
          this.applyPinch();
        }
        return;
      }

      // 6) Mouse pan
      if (this.mousePanPointerId === e.pointerId && this.mousePanLast) {
        const dx = loc.x - this.mousePanLast.x;
        const dy = loc.y - this.mousePanLast.y;
        this.mousePanLast = loc;
        this.camX -= dx / this.zoom;
        this.camY -= dy / this.zoom;
        this.clampCamera();
        this.markBaseDirty();
        this.markLiveDirty();
      }
    });

    const endPointer = (e: PointerEvent) => {
      if (e.pointerType === "pen" || e.pointerType === "eraser") {
        this.penContactDown = false;
        this.lastPenUpTime = performance.now();
        if (this.syntheticEraseActive) {
          this.syntheticEraseActive = false;
          this.finishErase();
        }
      }
      if (this.rulerDragPointerId === e.pointerId) {
        this.rulerDragPointerId = null;
        this.rulerDragMode = "none";
      }

      if (this.activeStrokePointerId === e.pointerId) {
        this.finishStroke();
      }

      if (this.erasingPointerId === e.pointerId) {
        this.finishErase();
      }

      if (this.lassoPointerId === e.pointerId) {
        this.finishLassoOrTransform();
      }

      if (this.mousePanPointerId === e.pointerId) {
        this.mousePanPointerId = null;
        this.mousePanLast = null;
      }

      if (e.pointerType === "touch" && this.touches.has(e.pointerId)) {
        this.touches.delete(e.pointerId);
        if (this.touches.size < 2) {
          this.lastPinchMid = null;
          this.lastPinchDist = 0;
        }
        if (this.touches.size === 0) {
          const elapsed = performance.now() - this.gestureStartTime;
          if (!this.gestureMoved && elapsed < 280 && !this.toolState.canvasLocked) {
            if (this.maxTouchesInGesture === 2 && this.host.getSettings().twoFingerUndo) {
              this.undo();
            } else if (this.maxTouchesInGesture === 3 && this.host.getSettings().threeFingerRedo) {
              this.redo();
            }
          }
          this.maxTouchesInGesture = 0;
        }
      }

      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };

    el.addEventListener("pointerup", endPointer);
    el.addEventListener("pointercancel", endPointer);
    el.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "pen" || e.pointerType === "eraser" || e.pointerType === "mouse") {
        this.hoverPos.visible = false;
        if (e.pointerType === "pen" || e.pointerType === "eraser") {
          this.penContactDown = false;
          this.barrelHeld = false;
          if (this.syntheticEraseActive) {
            this.syntheticEraseActive = false;
            this.finishErase();
          }
        }
        this.markLiveDirty();
      }
    });

    // Smooth wheel scrolling & Ctrl+Wheel zoom on desktop
    el.addEventListener(
      "wheel",
      (e: WheelEvent) => {
        e.preventDefault();
        if (this.toolState.canvasLocked) return;
        const loc = getLocal(e);
        if (e.ctrlKey || e.metaKey) {
          const worldBefore = this.screenToWorld(loc.x, loc.y);
          const factor = e.deltaY < 0 ? 1.12 : 0.89;
          this.zoom = Math.max(0.4, Math.min(4.0, this.zoom * factor));
          const worldAfter = this.screenToWorld(loc.x, loc.y);
          this.camX += worldBefore.x - worldAfter.x;
          this.camY += worldBefore.y - worldAfter.y;
        } else {
          this.camX += e.deltaX / this.zoom;
          this.camY += e.deltaY / this.zoom;
        }
        this.clampCamera();
        this.markBaseDirty();
        this.markLiveDirty();
        this.updateStatusPill();
      },
      { passive: false }
    );
  }

  private initPinch(): void {
    const arr = Array.from(this.touches.values());
    if (arr.length < 2) return;
    this.lastPinchDist = Math.hypot(arr[1].x - arr[0].x, arr[1].y - arr[0].y);
    this.lastPinchMid = { x: (arr[0].x + arr[1].x) / 2, y: (arr[0].y + arr[1].y) / 2 };
  }

  private applyPinch(): void {
    const arr = Array.from(this.touches.values());
    if (arr.length < 2) return;
    const d = Math.hypot(arr[1].x - arr[0].x, arr[1].y - arr[0].y);
    const mid = { x: (arr[0].x + arr[1].x) / 2, y: (arr[0].y + arr[1].y) / 2 };

    if (this.lastPinchDist > 12 && this.lastPinchMid) {
      const worldBefore = this.screenToWorld(this.lastPinchMid.x, this.lastPinchMid.y);
      const scale = d / this.lastPinchDist;
      this.zoom = Math.max(0.4, Math.min(4.0, this.zoom * scale));
      const worldAfter = this.screenToWorld(mid.x, mid.y);
      this.camX += worldBefore.x - worldAfter.x;
      this.camY += worldBefore.y - worldAfter.y;
      this.clampCamera();
      this.markBaseDirty();
      this.markLiveDirty();
      this.updateStatusPill();
    }
    this.lastPinchDist = d;
    this.lastPinchMid = mid;
  }

  // ---- Drawing / Inking ----

  private beginStroke(
    e: PointerEvent,
    screenPt: Point2D,
    pageIndex: number,
    px: number,
    py: number,
    tool: "pen" | "highlighter"
  ): void {
    this.clearSnapTimer();
    this.shapeSnappedCurrent = false;
    this.activeRulerSnapSide = null;

    // Check ruler edge proximity for instant Samsung Notes straightedge snapping!
    if (this.ruler.visible) {
      const halfH = 29;
      const top = distanceToRulerEdge(screenPt, this.ruler.x, this.ruler.y, this.ruler.angle, this.ruler.length / 2 + 12, -halfH);
      const bot = distanceToRulerEdge(screenPt, this.ruler.x, this.ruler.y, this.ruler.angle, this.ruler.length / 2 + 12, halfH);
      const near = top.dist < bot.dist ? { side: -halfH, res: top } : { side: halfH, res: bot };
      if (near.res.dist < 22) {
        this.activeRulerSnapSide = near.side;
        const sw = this.screenToWorld(near.res.projected.x, near.res.projected.y);
        const page = this.doc.pages[pageIndex];
        const tops = this.getPageTops();
        px = sw.x + page.width / 2;
        py = sw.y - tops[pageIndex];
      }
    }

    const pressure = e.pressure > 0 ? e.pressure : 0.5;
    const pt: StrokePoint = {
      x: px,
      y: py,
      p: pressure,
      tx: e.tiltX,
      ty: e.tiltY,
      t: e.timeStamp,
    };

    const isHl = tool === "highlighter";
    this.activeStrokePage = pageIndex;
    this.activeStrokePointerId = e.pointerId;
    this.activePredictedPts = [];
    this.activeStroke = {
      id: uid("s"),
      tool,
      penType: isHl ? "calligraphy" : this.toolState.penType,
      color: isHl ? this.toolState.highlighterColor : this.toolState.penColor,
      size: isHl ? this.toolState.highlighterSize : this.toolState.penSize,
      opacity: isHl ? this.toolState.highlighterOpacity : this.toolState.penOpacity,
      points: [pt],
      straight: isHl && this.toolState.highlighterStraight,
    };
    this.lastSnapCheckPt = { x: px, y: py };
    this.markLiveDirty();
  }

  private appendStrokeSample(
    screenPt: Point2D,
    pressureRaw: number,
    tiltX: number,
    tiltY: number,
    timeStamp: number
  ): void {
    if (!this.activeStroke) return;
    let sx = screenPt.x;
    let sy = screenPt.y;

    if (this.activeRulerSnapSide !== null && this.ruler.visible) {
      const proj = projectPointToRuler(
        screenPt,
        this.ruler.x,
        this.ruler.y,
        this.ruler.angle,
        this.activeRulerSnapSide
      );
      sx = proj.x;
      sy = proj.y;
    }

    const world = this.screenToWorld(sx, sy);
    const page = this.doc.pages[this.activeStrokePage];
    const tops = this.getPageTops();
    let px = world.x + page.width / 2;
    let py = world.y - tops[this.activeStrokePage];

    // If shape already snapped during hold, keep dragging endpoints cleanly!
    if (this.shapeSnappedCurrent && this.activeStroke.shape) {
      const sh = this.activeStroke.shape;
      if (sh.kind === "line") {
        const end = snapLineAngle(sh.points[0], { x: px, y: py }, 7);
        sh.points[1] = end;
      }
      return;
    }

    // Straight-line highlighter mode
    if (this.activeStroke.straight) {
      const start = this.activeStroke.points[0];
      const snapped = snapLineAngle(start, { x: px, y: py }, 8);
      this.activeStroke.points = [start, { x: snapped.x, y: snapped.y, p: 0.5 }];
      return;
    }

    const pressure = pressureRaw > 0 ? pressureRaw : 0.5;
    const prev = this.activeStroke.points[this.activeStroke.points.length - 1];
    if (dist(prev, { x: px, y: py }) < 0.7) {
      // Check hold-to-snap stillness
      this.armSnapTimer({ x: px, y: py });
      return;
    }

    this.activeStroke.points.push({ x: px, y: py, p: pressure, tx: tiltX, ty: tiltY, t: timeStamp });

    // Re-arm hold-to-snap timer when moved meaningfully
    if (this.lastSnapCheckPt && dist(this.lastSnapCheckPt, { x: px, y: py }) > 7) {
      this.lastSnapCheckPt = { x: px, y: py };
      this.clearSnapTimer();
      this.armSnapTimer({ x: px, y: py });
    }
  }

  private armSnapTimer(pt: Point2D): void {
    if (!this.toolState.snapToShape || this.activeRulerSnapSide !== null) return;
    if (this.shapeSnapTimer !== null || !this.activeStroke || this.activeStroke.points.length < 7) return;
    this.shapeSnapTimer = window.setTimeout(() => {
      this.shapeSnapTimer = null;
      if (!this.activeStroke || this.shapeSnappedCurrent) return;
      const shape = detectShape(this.activeStroke.points);
      if (shape) {
        this.activeStroke.shape = shape;
        this.shapeSnappedCurrent = true;
        this.snapFlashUntil = performance.now() + 260;
        this.markLiveDirty();
      }
    }, 440);
    void pt;
  }

  private clearSnapTimer(): void {
    if (this.shapeSnapTimer !== null) {
      window.clearTimeout(this.shapeSnapTimer);
      this.shapeSnapTimer = null;
    }
  }

  private cancelActiveStroke(): void {
    this.clearSnapTimer();
    this.activeStroke = null;
    this.activeStrokePointerId = null;
    this.activePredictedPts = [];
    this.shapeSnappedCurrent = false;
    this.markLiveDirty();
  }

  private finishStroke(): void {
    this.clearSnapTimer();
    if (!this.activeStroke) return;
    const stroke = this.activeStroke;
    const pageIdx = this.activeStrokePage;
    this.activeStroke = null;
    this.activeStrokePointerId = null;
    this.activePredictedPts = [];
    this.activeRulerSnapSide = null;
    this.shapeSnappedCurrent = false;

    // Commit exact points drawn on live canvas so strokes NEVER shift on release!
    computeStrokeBBox(stroke);

    const page = this.doc.pages[pageIdx];
    if (!page) return;

    // Infinite scroll auto-expands page seamlessly as you write near bottom!
    const bb = getStrokeBBox(stroke);
    const prevHeight = page.height;
    const grew =
      this.doc.scrollMode === "infinite" && bb.maxY > page.height - 260
        ? Math.ceil(bb.maxY + 540 - page.height)
        : 0;

    page.strokes.push(stroke);
    if (grew > 0) page.height += grew;

    this.history.push({
      label: "Draw",
      undo: (d) => {
        const p = d.pages[pageIdx];
        if (!p) return;
        const i = p.strokes.findIndex((s) => s.id === stroke.id);
        if (i >= 0) p.strokes.splice(i, 1);
        if (grew > 0) p.height = prevHeight;
      },
      redo: (d) => {
        const p = d.pages[pageIdx];
        if (!p) return;
        p.strokes.push(stroke);
        if (grew > 0) p.height = prevHeight + grew;
      },
    });

    this.markBaseDirty();
    this.markLiveDirty();
    this.toolbar.sync();
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  // ---- Eraser (Stroke & Area!) ----

  private beginErase(pointerId: number, pageIndex: number, pt: Point2D): void {
    this.erasingPointerId = pointerId;
    this.eraserPageIdx = pageIndex;
    this.eraserLastPt = pt;
    this.eraserBeforePage = cloneValue(this.doc.pages[pageIndex]);
    this.eraserMutated = false;
    this.continueErase(pt);
  }

  private continueErase(pt: Point2D): void {
    const page = this.doc.pages[this.eraserPageIdx];
    if (!page) return;
    const r = this.toolState.eraserSize;
    const prev = this.eraserLastPt || pt;
    const hlOnly = this.toolState.eraserHighlighterOnly;

    if (this.toolState.eraserMode === "stroke") {
      const before = page.strokes.length;
      page.strokes = page.strokes.filter((s) => {
        if (hlOnly && s.tool !== "highlighter") return true;
        return !segmentHitTestStroke(s, prev, pt, r);
      });
      if (page.strokes.length !== before) {
        this.eraserMutated = true;
        this.markBaseDirty();
      }
    } else {
      const next: Stroke[] = [];
      let changed = false;
      for (const s of page.strokes) {
        if (hlOnly && s.tool !== "highlighter") {
          next.push(s);
          continue;
        }
        const split = splitStrokeByCircle(s, pt, r);
        if (split === null) {
          next.push(s);
        } else {
          changed = true;
          next.push(...split);
        }
      }
      if (changed) {
        page.strokes = next;
        this.eraserMutated = true;
        this.markBaseDirty();
      }
    }
    this.eraserLastPt = pt;
  }

  private finishErase(): void {
    if (this.eraserMutated && this.eraserBeforePage) {
      const idx = this.eraserPageIdx;
      const before = this.eraserBeforePage;
      const after = cloneValue(this.doc.pages[idx]);
      this.history.push({
        label: "Erase",
        undo: (d) => {
          d.pages[idx] = cloneValue(before);
          d.pages[idx].strokes.forEach(computeStrokeBBox);
        },
        redo: (d) => {
          d.pages[idx] = cloneValue(after);
          d.pages[idx].strokes.forEach(computeStrokeBBox);
        },
      });
      this.toolbar.sync();
      if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
      this.scheduleSave();
    }
    this.erasingPointerId = null;
    this.eraserLastPt = null;
    this.eraserBeforePage = null;
    this.eraserMutated = false;
  }

  // ---- Lasso & Selection Transforms ----

  private beginLassoOrTransform(
    pointerId: number,
    world: Point2D,
    pageIndex: number,
    pt: Point2D
  ): void {
    this.lassoPointerId = pointerId;
    this.transformMode = "none";

    // Check handles on existing selection first
    if (this.selection && this.selection.pageIndex === pageIndex) {
      const bb = this.selection.bbox;
      const pad = 6 / this.zoom;
      const x = bb.minX - pad;
      const y = bb.minY - pad;
      const w = bb.maxX - bb.minX + pad * 2;
      const h = bb.maxY - bb.minY + pad * 2;
      const hr = 14 / this.zoom;

      // Rotate handle
      const rotPt = { x: x + w / 2, y: y - 24 / this.zoom };
      if (dist(pt, rotPt) <= hr) {
        this.beginTransform("rotate", pt, -1);
        return;
      }

      // Corner scale handles
      const corners = [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ];
      for (let i = 0; i < corners.length; i++) {
        if (dist(pt, corners[i]) <= hr) {
          this.beginTransform("scale", pt, i);
          return;
        }
      }

      // Inside bounding box -> move
      if (bboxContainsPoint(bb, pt, pad)) {
        this.beginTransform("move", pt, -1);
        return;
      }
    }

    // Start new lasso / rect selection
    this.clearSelection();
    this.lassoPageIdx = pageIndex;
    this.lassoStartPt = pt;
    this.lassoPath = [pt];
    this.markLiveDirty();
    void world;
  }

  private beginTransform(mode: "move" | "scale" | "rotate", pt: Point2D, corner: number): void {
    if (!this.selection) return;
    const page = this.doc.pages[this.selection.pageIndex];
    this.lassoPageIdx = this.selection.pageIndex;
    this.transformMode = mode;
    this.transformStartWorld = pt;
    this.transformCorner = corner;
    this.transformCurAngle = 0;
    this.transformBeforeSnap = {
      strokes: cloneValue(page.strokes.filter((s) => this.selection!.strokeIds.includes(s.id))),
      textBoxes: cloneValue(page.textBoxes.filter((t) => this.selection!.textBoxIds.includes(t.id))),
      images: cloneValue(page.images.filter((im) => this.selection!.imageIds.includes(im.id))),
      bbox: { ...this.selection.bbox },
    };
    this.selBar.hide();
  }

  private continueLassoOrTransform(pt: Point2D): void {
    if (this.transformMode !== "none" && this.selection && this.transformBeforeSnap && this.transformStartWorld) {
      const page = this.doc.pages[this.selection.pageIndex];
      const before = this.transformBeforeSnap;
      const cx = (before.bbox.minX + before.bbox.maxX) / 2;
      const cy = (before.bbox.minY + before.bbox.maxY) / 2;

      let dx = 0;
      let dy = 0;
      let sx = 1;
      let sy = 1;
      let angle = 0;

      if (this.transformMode === "move") {
        dx = pt.x - this.transformStartWorld.x;
        dy = pt.y - this.transformStartWorld.y;
      } else if (this.transformMode === "rotate") {
        const a0 = Math.atan2(this.transformStartWorld.y - cy, this.transformStartWorld.x - cx);
        const a1 = Math.atan2(pt.y - cy, pt.x - cx);
        angle = a1 - a0;
        this.transformCurAngle = angle;
      } else if (this.transformMode === "scale") {
        const d0 = Math.max(12, Math.hypot(this.transformStartWorld.x - cx, this.transformStartWorld.y - cy));
        const d1 = Math.max(12, Math.hypot(pt.x - cx, pt.y - cy));
        const factor = Math.max(0.2, Math.min(5, d1 / d0));
        sx = factor;
        sy = factor;
        void this.transformCorner;
      }

      // Restore cloned originals and apply fresh transform (zero floating-point drift!)
      for (const orig of before.strokes) {
        const target = page.strokes.find((s) => s.id === orig.id);
        if (!target) continue;
        const copy = cloneValue(orig);
        transformStroke(copy, cx, cy, dx, dy, sx, sy, angle);
        Object.assign(target, copy);
      }
      for (const orig of before.textBoxes) {
        const target = page.textBoxes.find((t) => t.id === orig.id);
        if (!target) continue;
        const p = transformPoint({ x: orig.x, y: orig.y }, cx, cy, dx, dy, sx, sy, angle);
        target.x = p.x;
        target.y = p.y;
        target.width = Math.max(80, orig.width * sx);
        target.fontSize = Math.max(10, orig.fontSize * sy);
        target.rotation = (orig.rotation || 0) + angle;
      }
      for (const orig of before.images) {
        const target = page.images.find((im) => im.id === orig.id);
        if (!target) continue;
        const ocx = orig.x + orig.width / 2;
        const ocy = orig.y + orig.height / 2;
        const nc = transformPoint({ x: ocx, y: ocy }, cx, cy, dx, dy, sx, sy, angle);
        target.width = Math.max(30, orig.width * sx);
        target.height = Math.max(30, orig.height * sy);
        target.x = nc.x - target.width / 2;
        target.y = nc.y - target.height / 2;
        target.rotation = (orig.rotation || 0) + angle;
      }

      this.recomputeSelectionBBox();
      this.markBaseDirty();
      this.markLiveDirty();
      return;
    }

    // Recording freeform lasso or rect
    this.lassoPath.push(pt);
    this.markLiveDirty();
  }

  private finishLassoOrTransform(): void {
    const mode = this.transformMode;
    this.lassoPointerId = null;
    this.transformMode = "none";

    if (mode !== "none" && this.selection && this.transformBeforeSnap) {
      const idx = this.selection.pageIndex;
      const before = this.transformBeforeSnap;
      const page = this.doc.pages[idx];
      const after = {
        strokes: cloneValue(page.strokes.filter((s) => this.selection!.strokeIds.includes(s.id))),
        textBoxes: cloneValue(page.textBoxes.filter((t) => this.selection!.textBoxIds.includes(t.id))),
        images: cloneValue(page.images.filter((im) => this.selection!.imageIds.includes(im.id))),
      };
      this.transformBeforeSnap = null;
      this.transformStartWorld = null;

      this.history.push({
        label: "Transform",
        undo: (d) => {
          const p = d.pages[idx];
          for (const s of before.strokes) {
            const t = p.strokes.find((x) => x.id === s.id);
            if (t) Object.assign(t, cloneValue(s));
            if (t) computeStrokeBBox(t);
          }
          for (const tb of before.textBoxes) {
            const t = p.textBoxes.find((x) => x.id === tb.id);
            if (t) Object.assign(t, cloneValue(tb));
          }
          for (const im of before.images) {
            const t = p.images.find((x) => x.id === im.id);
            if (t) Object.assign(t, cloneValue(im));
          }
          this.recomputeSelectionBBox();
        },
        redo: (d) => {
          const p = d.pages[idx];
          for (const s of after.strokes) {
            const t = p.strokes.find((x) => x.id === s.id);
            if (t) Object.assign(t, cloneValue(s));
            if (t) computeStrokeBBox(t);
          }
          for (const tb of after.textBoxes) {
            const t = p.textBoxes.find((x) => x.id === tb.id);
            if (t) Object.assign(t, cloneValue(tb));
          }
          for (const im of after.images) {
            const t = p.images.find((x) => x.id === im.id);
            if (t) Object.assign(t, cloneValue(im));
          }
          this.recomputeSelectionBBox();
        },
      });
      this.syncSelectionBarPosition();
      this.toolbar.sync();
      this.scheduleSave();
      this.markLiveDirty();
      return;
    }

    // Complete new selection!
    const page = this.doc.pages[this.lassoPageIdx];
    if (!page || this.lassoPath.length < 2) {
      this.lassoPath = [];
      this.markLiveDirty();
      return;
    }

    let strokeIds: string[] = [];
    let textBoxIds: string[] = [];
    let imageIds: string[] = [];

    if (this.toolState.lassoMode === "rect" && this.lassoStartPt) {
      const end = this.lassoPath[this.lassoPath.length - 1];
      const rect: BBox = {
        minX: Math.min(this.lassoStartPt.x, end.x),
        minY: Math.min(this.lassoStartPt.y, end.y),
        maxX: Math.max(this.lassoStartPt.x, end.x),
        maxY: Math.max(this.lassoStartPt.y, end.y),
      };
      // Small tap selects topmost stroke / text / image
      if (Math.hypot(rect.maxX - rect.minX, rect.maxY - rect.minY) < 8) {
        this.selectSingleAt(page, end);
      } else {
        strokeIds = page.strokes.filter((s) => strokeInRect(s, rect)).map((s) => s.id);
        textBoxIds = page.textBoxes
          .filter((tb) => bboxContainsPoint(rect, { x: tb.x + tb.width / 2, y: tb.y + 16 }))
          .map((tb) => tb.id);
        imageIds = page.images
          .filter((im) => !im.locked && bboxContainsPoint(rect, { x: im.x + im.width / 2, y: im.y + im.height / 2 }))
          .map((im) => im.id);
        this.applySelection(this.lassoPageIdx, strokeIds, textBoxIds, imageIds);
      }
    } else if (this.lassoPath.length >= 4) {
      const poly = this.lassoPath;
      strokeIds = page.strokes.filter((s) => strokeInPolygon(s, poly)).map((s) => s.id);
      textBoxIds = page.textBoxes
        .filter((tb) => {
          const bb = getTextBoxBBox(tb);
          return bb.minX >= Math.min(...poly.map((p) => p.x)) - 20 &&
            bb.maxX <= Math.max(...poly.map((p) => p.x)) + 20 &&
            bb.minY >= Math.min(...poly.map((p) => p.y)) - 20 &&
            bb.maxY <= Math.max(...poly.map((p) => p.y)) + 20;
        })
        .map((tb) => tb.id);
      imageIds = page.images
        .filter((im) => !im.locked)
        .filter((im) => {
          const bb = getImageBBox(im);
          return bb.minX >= Math.min(...poly.map((p) => p.x)) - 20 &&
            bb.maxX <= Math.max(...poly.map((p) => p.x)) + 20 &&
            bb.minY >= Math.min(...poly.map((p) => p.y)) - 20 &&
            bb.maxY <= Math.max(...poly.map((p) => p.y)) + 20;
        })
        .map((im) => im.id);
      this.applySelection(this.lassoPageIdx, strokeIds, textBoxIds, imageIds);
    } else {
      this.selectSingleAt(page, this.lassoPath[this.lassoPath.length - 1]);
    }

    this.lassoPath = [];
    this.lassoStartPt = null;
    this.markLiveDirty();
  }

  private selectSingleAt(page: Page, pt: Point2D): void {
    for (let i = page.textBoxes.length - 1; i >= 0; i--) {
      if (bboxContainsPoint(getTextBoxBBox(page.textBoxes[i]), pt, 8)) {
        this.applySelection(this.lassoPageIdx, [], [page.textBoxes[i].id], []);
        return;
      }
    }
    for (let i = page.images.length - 1; i >= 0; i--) {
      const im = page.images[i];
      if (!im.locked && bboxContainsPoint(getImageBBox(im), pt, 6)) {
        this.applySelection(this.lassoPageIdx, [], [], [im.id]);
        return;
      }
    }
    for (let i = page.strokes.length - 1; i >= 0; i--) {
      if (hitTestStroke(page.strokes[i], pt, 10)) {
        this.applySelection(this.lassoPageIdx, [page.strokes[i].id], [], []);
        return;
      }
    }
  }

  private applySelection(pageIndex: number, strokeIds: string[], textBoxIds: string[], imageIds: string[]): void {
    if (strokeIds.length === 0 && textBoxIds.length === 0 && imageIds.length === 0) {
      this.clearSelection();
      return;
    }
    this.selection = {
      pageIndex,
      strokeIds,
      textBoxIds,
      imageIds,
      bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      rotation: 0,
    };
    this.recomputeSelectionBBox();
    this.syncSelectionBarPosition();
    this.markLiveDirty();
  }

  private recomputeSelectionBBox(): void {
    if (!this.selection) return;
    const page = this.doc.pages[this.selection.pageIndex];
    if (!page) return;
    const boxes: BBox[] = [];
    for (const s of page.strokes) {
      if (this.selection.strokeIds.includes(s.id)) boxes.push(getStrokeBBox(s));
    }
    for (const tb of page.textBoxes) {
      if (this.selection.textBoxIds.includes(tb.id)) boxes.push(getTextBoxBBox(tb));
    }
    for (const im of page.images) {
      if (this.selection.imageIds.includes(im.id)) boxes.push(getImageBBox(im));
    }
    const merged = mergeBBoxes(boxes);
    if (!merged) {
      this.clearSelection();
      return;
    }
    this.selection.bbox = merged;
  }

  private syncSelectionBarPosition(): void {
    if (!this.selection || this.transformMode !== "none") {
      this.selBar?.hide();
      return;
    }
    const bb = this.selection.bbox;
    const topCenter = this.pageToWorld(this.selection.pageIndex, (bb.minX + bb.maxX) / 2, bb.minY);
    const sc = this.worldToScreen(topCenter.x, topCenter.y);
    this.selBar?.showAt(sc.x, sc.y, this.viewW);
  }

  private clearSelection(): void {
    this.selection = null;
    this.selBar?.hide();
    this.markLiveDirty();
  }

  private clearSelectionIfNeeded(): void {
    if (this.toolState.activeTool !== "lasso" && this.selection) {
      this.clearSelection();
    }
  }

  private recolorSelection(hex: string): void {
    if (!this.selection) return;
    const idx = this.selection.pageIndex;
    const page = this.doc.pages[idx];
    const before = cloneValue(page);
    for (const s of page.strokes) {
      if (this.selection.strokeIds.includes(s.id)) s.color = hex;
    }
    for (const tb of page.textBoxes) {
      if (this.selection.textBoxIds.includes(tb.id)) tb.color = hex;
    }
    this.history.push(makePageSnapshotCommand("Recolor", () => this.doc.pages[idx], (sn) => {
      this.doc.pages[idx] = sn;
      this.doc.pages[idx].strokes.forEach(computeStrokeBBox);
    }, before));
    this.markBaseDirty();
    this.scheduleSave();
  }

  private resizeSelectionStrokeWidth(delta: number): void {
    if (!this.selection) return;
    const idx = this.selection.pageIndex;
    const page = this.doc.pages[idx];
    const before = cloneValue(page);
    for (const s of page.strokes) {
      if (this.selection.strokeIds.includes(s.id)) {
        s.size = Math.max(1, Math.min(48, s.size + delta));
        computeStrokeBBox(s);
      }
    }
    this.recomputeSelectionBBox();
    this.history.push(makePageSnapshotCommand("Thickness", () => this.doc.pages[idx], (sn) => {
      this.doc.pages[idx] = sn;
      this.doc.pages[idx].strokes.forEach(computeStrokeBBox);
    }, before));
    this.markBaseDirty();
    this.markLiveDirty();
    this.scheduleSave();
  }

  private duplicateSelection(): void {
    if (!this.selection) return;
    const idx = this.selection.pageIndex;
    const page = this.doc.pages[idx];
    const before = cloneValue(page);
    const offset = 22;
    const newS: string[] = [];
    const newT: string[] = [];
    const newI: string[] = [];

    for (const id of this.selection.strokeIds) {
      const orig = page.strokes.find((s) => s.id === id);
      if (!orig) continue;
      const copy = cloneValue(orig);
      copy.id = uid("s");
      transformStroke(copy, 0, 0, offset, offset, 1, 1, 0);
      page.strokes.push(copy);
      newS.push(copy.id);
    }
    for (const id of this.selection.textBoxIds) {
      const orig = page.textBoxes.find((t) => t.id === id);
      if (!orig) continue;
      const copy = cloneValue(orig);
      copy.id = uid("tb");
      copy.x += offset;
      copy.y += offset;
      page.textBoxes.push(copy);
      newT.push(copy.id);
    }
    for (const id of this.selection.imageIds) {
      const orig = page.images.find((im) => im.id === id);
      if (!orig) continue;
      const copy = cloneValue(orig);
      copy.id = uid("im");
      copy.x += offset;
      copy.y += offset;
      page.images.push(copy);
      newI.push(copy.id);
    }

    this.history.push(makePageSnapshotCommand("Duplicate", () => this.doc.pages[idx], (sn) => {
      this.doc.pages[idx] = sn;
      this.doc.pages[idx].strokes.forEach(computeStrokeBBox);
    }, before));
    this.applySelection(idx, newS, newT, newI);
    this.markBaseDirty();
    this.scheduleSave();
  }

  private deleteSelection(): void {
    if (!this.selection) return;
    const idx = this.selection.pageIndex;
    const page = this.doc.pages[idx];
    const before = cloneValue(page);
    page.strokes = page.strokes.filter((s) => !this.selection!.strokeIds.includes(s.id));
    page.textBoxes = page.textBoxes.filter((t) => !this.selection!.textBoxIds.includes(t.id));
    page.images = page.images.filter((im) => !this.selection!.imageIds.includes(im.id));
    this.history.push(makePageSnapshotCommand("Delete", () => this.doc.pages[idx], (sn) => {
      this.doc.pages[idx] = sn;
      this.doc.pages[idx].strokes.forEach(computeStrokeBBox);
    }, before));
    this.clearSelection();
    this.markBaseDirty();
    this.scheduleSave();
  }

  // ---- Ruler Hit Testing ----

  private hitTestRuler(loc: Point2D): "none" | "move" | "rotate-left" | "rotate-right" {
    const dx = loc.x - this.ruler.x;
    const dy = loc.y - this.ruler.y;
    const cos = Math.cos(-this.ruler.angle);
    const sin = Math.sin(-this.ruler.angle);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;
    const hw = this.ruler.length / 2;
    const hh = 29;
    if (Math.abs(ly) > hh || Math.abs(lx) > hw) return "none";
    if (lx < -hw + 54) return "rotate-left";
    if (lx > hw - 54) return "rotate-right";
    return "move";
  }

  // ---- Text Boxes & Sticky Notes ----

  private handleTextTap(pageIndex: number, px: number, py: number): void {
    const page = this.doc.pages[pageIndex];
    if (!page) return;
    for (let i = page.textBoxes.length - 1; i >= 0; i--) {
      const tb = page.textBoxes[i];
      if (bboxContainsPoint(getTextBoxBBox(tb), { x: px, y: py }, 6)) {
        this.openTextBoxEditor(pageIndex, tb, false);
        return;
      }
    }
    const tb: TextBox = {
      id: uid("tb"),
      x: Math.max(20, Math.min(page.width - 220, px)),
      y: Math.max(20, Math.min(page.height - 60, py)),
      width: 240,
      text: "",
      fontSize: this.toolState.textSize,
      color: this.toolState.penColor,
      bold: this.toolState.textBold,
      italic: this.toolState.textItalic,
      align: "left",
    };
    this.openTextBoxEditor(pageIndex, tb, true);
  }

  private createTextBoxAtCenter(): void {
    const idx = this.currentPageIdx;
    const page = this.doc.pages[idx];
    const tb: TextBox = {
      id: uid("tb"),
      x: Math.round(page.width / 2 - 130),
      y: Math.round(Math.min(page.height - 140, Math.max(60, this.camY - this.getPageTops()[idx] + this.viewH * 0.3 / this.zoom))),
      width: 260,
      text: "",
      fontSize: 18,
      color: this.toolState.penColor,
      bold: false,
      italic: false,
      align: "left",
    };
    this.openTextBoxEditor(idx, tb, true);
  }

  private createStickyNoteAtCenter(bgColor: string): void {
    const idx = this.currentPageIdx;
    const page = this.doc.pages[idx];
    const tb: TextBox = {
      id: uid("tb"),
      x: Math.round(page.width / 2 - 110),
      y: Math.round(Math.min(page.height - 200, Math.max(60, this.camY - this.getPageTops()[idx] + this.viewH * 0.25 / this.zoom))),
      width: 220,
      height: 160,
      text: "",
      fontSize: 16,
      color: "#111827",
      bold: false,
      italic: false,
      align: "left",
      bgColor,
    };
    this.openTextBoxEditor(idx, tb, true);
  }

  private openTextBoxEditor(pageIndex: number, tb: TextBox, isNew: boolean): void {
    const world = this.pageToWorld(pageIndex, tb.x, tb.y);
    const sc = this.worldToScreen(world.x, world.y);
    this.textEditor.open(this.rootEl, tb, sc.x, sc.y, this.zoom, (next) => {
      const page = this.doc.pages[pageIndex];
      if (!page) return;
      const before = cloneValue(page);
      if (!next) {
        if (!isNew) {
          page.textBoxes = page.textBoxes.filter((t) => t.id !== tb.id);
        } else {
          return;
        }
      } else if (isNew) {
        page.textBoxes.push(next);
      } else {
        const idx = page.textBoxes.findIndex((t) => t.id === tb.id);
        if (idx >= 0) page.textBoxes[idx] = next;
      }
      this.history.push(makePageSnapshotCommand("Text", () => this.doc.pages[pageIndex], (sn) => {
        this.doc.pages[pageIndex] = sn;
      }, before));
      this.markBaseDirty();
      this.toolbar.sync();
      this.scheduleSave();
    });
  }

  // ---- Images & PDF Import ----

  private pickAndInsertImage(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const src = String(reader.result || "");
        const img = new Image();
        img.onload = () => {
          const page = this.doc.pages[this.currentPageIdx];
          const maxW = Math.min(page.width * 0.72, img.naturalWidth);
          const scale = maxW / Math.max(1, img.naturalWidth);
          const w = Math.round(img.naturalWidth * scale);
          const h = Math.round(img.naturalHeight * scale);
          const item: ImageItem = {
            id: uid("im"),
            x: Math.round((page.width - w) / 2),
            y: Math.round(Math.max(40, Math.min(page.height - h - 20, this.camY - this.getPageTops()[this.currentPageIdx] + 80))),
            width: w,
            height: h,
            src,
            opacity: 1,
          };
          const idx = this.currentPageIdx;
          const before = cloneValue(page);
          page.images.push(item);
          this.history.push(makePageSnapshotCommand("Insert Image", () => this.doc.pages[idx], (sn) => {
            this.doc.pages[idx] = sn;
          }, before));
          this.toolState.activeTool = "lasso";
          this.applySelection(idx, [], [], [item.id]);
          this.toolbar.sync();
          this.markBaseDirty();
          this.scheduleSave();
        };
        img.src = src;
      };
      reader.readAsDataURL(file);
    };
    input.click();
  }

  private pickAndImportPdf(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/pdf,.pdf";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const notice = new Notice("Importing PDF pages…", 0);
      try {
        const buf = await file.arrayBuffer();
        const presetW = this.doc.pageWidth || PAGE_PRESETS.tablet.width;
        const pages = await importPdfPages(buf, presetW, 50);
        if (pages.length === 0) {
          notice.setMessage("No pages found in PDF.");
          return;
        }
        const beforeDocs = cloneValue(this.doc.pages);
        // Replace single empty page, otherwise append
        const onlyEmpty =
          this.doc.pages.length === 1 &&
          this.doc.pages[0].strokes.length === 0 &&
          this.doc.pages[0].textBoxes.length === 0 &&
          this.doc.pages[0].images.length === 0 &&
          !this.doc.pages[0].pdfBackground;
        const newPages = pages.map((pp) => {
          const pg = createEmptyPage(pp.width, pp.height, "blank", "#FFFFFF");
          pg.pdfBackground = {
            id: uid("pdf"),
            x: 0,
            y: 0,
            width: pp.width,
            height: pp.height,
            src: pp.dataUrl,
            opacity: 1,
            behindInk: true,
            locked: true,
          };
          return pg;
        });
        this.doc.scrollMode = "pages";
        if (onlyEmpty) {
          this.doc.pages = newPages;
        } else {
          this.doc.pages.push(...newPages);
        }
        const afterDocs = cloneValue(this.doc.pages);
        this.history.push({
          label: "Import PDF",
          undo: (d) => {
            d.pages = cloneValue(beforeDocs);
          },
          redo: (d) => {
            d.pages = cloneValue(afterDocs);
          },
        });
        this.currentPageIdx = 0;
        this.camY = 0;
        this.fitWidth();
        this.markBaseDirty();
        if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
        this.scheduleSave();
        notice.setMessage(`Imported ${pages.length} PDF page${pages.length > 1 ? "s" : ""}.`);
        window.setTimeout(() => notice.hide(), 2200);
      } catch (err) {
        notice.setMessage(`PDF import failed: ${(err as Error).message}`);
        window.setTimeout(() => notice.hide(), 3500);
      }
    };
    input.click();
  }

  // ---- Page Operations ----

  private addPageAfter(index: number): void {
    const insertIdx = Math.min(this.doc.pages.length, index + 1);
    const pg = createEmptyPage(this.doc.pageWidth, this.doc.pageHeight);
    this.doc.pages.splice(insertIdx, 0, pg);
    this.history.push({
      label: "Add Page",
      undo: (d) => {
        d.pages.splice(insertIdx, 1);
      },
      redo: (d) => {
        d.pages.splice(insertIdx, 0, pg);
      },
    });
    this.scrollToPage(insertIdx);
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  private duplicatePage(index: number): void {
    const src = this.doc.pages[index];
    if (!src) return;
    const copy = cloneValue(src);
    copy.id = uid("p");
    copy.strokes.forEach((s) => {
      s.id = uid("s");
      computeStrokeBBox(s);
    });
    this.doc.pages.splice(index + 1, 0, copy);
    const inserted = cloneValue(copy);
    this.history.push({
      label: "Duplicate Page",
      undo: (d) => {
        d.pages.splice(index + 1, 1);
      },
      redo: (d) => {
        d.pages.splice(index + 1, 0, cloneValue(inserted));
      },
    });
    this.scrollToPage(index + 1);
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  private movePage(from: number, to: number): void {
    if (from === to || to < 0 || to >= this.doc.pages.length) return;
    const before = cloneValue(this.doc.pages);
    const [item] = this.doc.pages.splice(from, 1);
    this.doc.pages.splice(to, 0, item);
    const after = cloneValue(this.doc.pages);
    this.history.push({
      label: "Reorder Page",
      undo: (d) => {
        d.pages = cloneValue(before);
      },
      redo: (d) => {
        d.pages = cloneValue(after);
      },
    });
    this.currentPageIdx = to;
    this.markBaseDirty();
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  private deletePage(index: number): void {
    if (this.doc.pages.length <= 1) return;
    const removed = cloneValue(this.doc.pages[index]);
    this.doc.pages.splice(index, 1);
    this.history.push({
      label: "Delete Page",
      undo: (d) => {
        d.pages.splice(index, 0, cloneValue(removed));
      },
      redo: (d) => {
        d.pages.splice(index, 1);
      },
    });
    this.currentPageIdx = Math.min(index, this.doc.pages.length - 1);
    this.clampCamera();
    this.markBaseDirty();
    this.updateStatusPill();
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  private clearCurrentPage(): void {
    const idx = this.currentPageIdx;
    const page = this.doc.pages[idx];
    if (!page) return;
    const before = cloneValue(page);
    page.strokes = [];
    page.textBoxes = [];
    page.images = [];
    this.clearSelection();
    this.history.push(makePageSnapshotCommand("Clear Page", () => this.doc.pages[idx], (sn) => {
      this.doc.pages[idx] = sn;
      this.doc.pages[idx].strokes.forEach(computeStrokeBBox);
    }, before));
    this.markBaseDirty();
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  private setTemplate(tpl: PageTemplate, applyAll: boolean): void {
    if (applyAll) {
      this.doc.defaultTemplate = tpl;
      for (const p of this.doc.pages) p.template = undefined;
    } else {
      this.doc.pages[this.currentPageIdx].template = tpl;
    }
    this.markBaseDirty();
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  private setPaperColor(hex: string, applyAll: boolean): void {
    if (applyAll) {
      this.doc.defaultBgColor = hex;
      for (const p of this.doc.pages) p.bgColor = undefined;
    } else {
      this.doc.pages[this.currentPageIdx].bgColor = hex;
    }
    // Auto-switch default ink contrast if user picks dark paper
    if (isDarkColor(hex) && isDarkColor(this.toolState.penColor) && !this.toolState.darkModeAdapt) {
      this.toolState.penColor = "#F8FAFC";
      this.toolbar.sync();
    }
    this.markBaseDirty();
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  private setScrollMode(mode: ScrollMode): void {
    this.doc.scrollMode = mode;
    this.clampCamera();
    this.markBaseDirty();
    this.scheduleSave();
  }

  private scrollToPage(idx: number): void {
    const tops = this.getPageTops();
    if (idx < 0 || idx >= tops.length) return;
    this.currentPageIdx = idx;
    this.camY = tops[idx] - 24 / this.zoom;
    this.clampCamera();
    this.markBaseDirty();
    this.markLiveDirty();
    this.updateStatusPill();
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
  }

  // ---- Undo / Redo ----

  undo(): void {
    const cmd = this.history.undo(this.doc);
    if (!cmd) return;
    this.selection = null;
    this.selBar?.hide();
    this.clampCamera();
    this.markBaseDirty();
    this.markLiveDirty();
    this.toolbar.sync();
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  redo(): void {
    const cmd = this.history.redo(this.doc);
    if (!cmd) return;
    this.selection = null;
    this.selBar?.hide();
    this.clampCamera();
    this.markBaseDirty();
    this.markLiveDirty();
    this.toolbar.sync();
    if (this.sorter.isOpen()) this.sorter.render(this.doc, this.currentPageIdx);
    this.scheduleSave();
  }

  // ---- Exports ----

  async exportCurrentPagePng(): Promise<void> {
    const page = this.doc.pages[this.currentPageIdx];
    // Export true paper & ink colors (print-ready even while UI is in Dark Mode)
    const canvas = renderPageToCanvas(this.doc, page, 2, false, false);
    const blob = await canvasToBlob(canvas, "image/png");
    const name = `${this.doc.title}-p${this.currentPageIdx + 1}.png`.replace(/[\\/:*?"<>|]/g, "-");
    const arr = await blob.arrayBuffer();
    const outPath = this.getExportPath(name);
    await this.app.vault.createBinary(outPath, arr);
    new Notice(`Exported PNG → ${outPath}`);
  }

  async exportAllPagesPdf(): Promise<void> {
    const notice = new Notice("Generating PDF…", 0);
    try {
      const bytes = exportDocumentToPdfBytes(this.doc, 2, false, false);
      const name = `${this.doc.title}.pdf`.replace(/[\\/:*?"<>|]/g, "-");
      const outPath = this.getExportPath(name);
      await this.app.vault.createBinary(outPath, bytes.buffer as ArrayBuffer);
      notice.setMessage(`Exported PDF → ${outPath}`);
      window.setTimeout(() => notice.hide(), 2800);
    } catch (err) {
      notice.setMessage(`PDF export failed: ${(err as Error).message}`);
      window.setTimeout(() => notice.hide(), 3500);
    }
  }

  async exportCurrentPageSvg(): Promise<void> {
    const page = this.doc.pages[this.currentPageIdx];
    const svg = exportPageToSvg(this.doc, page, false, false);
    const name = `${this.doc.title}-p${this.currentPageIdx + 1}.svg`.replace(/[\\/:*?"<>|]/g, "-");
    const outPath = this.getExportPath(name);
    await this.app.vault.create(outPath, svg);
    new Notice(`Exported SVG → ${outPath}`);
  }

  private getExportPath(filename: string): string {
    const folder = this.file?.parent?.path && this.file.parent.path !== "/" ? `${this.file.parent.path}/` : "";
    let candidate = `${folder}${filename}`;
    let n = 1;
    const dot = filename.lastIndexOf(".");
    const stem = dot >= 0 ? filename.slice(0, dot) : filename;
    const ext = dot >= 0 ? filename.slice(dot) : "";
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = `${folder}${stem}-${n++}${ext}`;
    }
    return candidate;
  }

  // ---- Status & Cursors & Keyboard Shortcuts ----

  private updateStatusPill(): void {
    if (!this.statusPill) return;
    const pct = Math.round(this.zoom * 100);
    const pageText =
      this.doc.scrollMode === "infinite"
        ? "Infinite"
        : `${this.currentPageIdx + 1} / ${this.doc.pages.length}`;
    this.statusPill.empty();
    if (this.isDirty) {
      this.statusPill.createSpan({ cls: "spen-save-dot" });
    }
    this.statusPill.toggleClass("is-locked", this.toolState.canvasLocked);
    if (this.toolState.canvasLocked) {
      this.statusPill.createSpan({ text: `Locked  •  ${pageText}  •  ${pct}%` });
    } else {
      this.statusPill.createSpan({ text: `${pageText}  •  ${pct}%` });
    }
  }

  private updateCursorStyle(): void {
    if (!this.liveCanvas) return;
    if (this.toolState.canvasLocked) {
      this.liveCanvas.style.cursor = "default";
    } else if (this.toolState.readOnly || this.toolState.activeTool === "pan") {
      this.liveCanvas.style.cursor = "grab";
    } else if (this.toolState.activeTool === "text") {
      this.liveCanvas.style.cursor = "text";
    } else if (this.toolState.activeTool === "eraser") {
      this.liveCanvas.style.cursor = "none";
    } else if (this.toolState.activeTool === "lasso") {
      this.liveCanvas.style.cursor = "crosshair";
    } else {
      this.liveCanvas.style.cursor = "crosshair";
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    // Only handle shortcuts when this view is active and not typing inside an input
    if (this.app.workspace.getActiveViewOfType(SpenNoteView) !== this) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    if (e.code === "Space") {
      this.spacePressed = true;
      return;
    }

    if (this.toolState.canvasLocked) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      this.redo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "0") {
      e.preventDefault();
      this.fitWidth();
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && this.selection) {
      e.preventDefault();
      this.deleteSelection();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "p") {
      this.toolState.activeTool = "pen";
      this.toolState.readOnly = false;
    } else if (k === "h") {
      this.toolState.activeTool = "highlighter";
      this.toolState.readOnly = false;
    } else if (k === "e") {
      this.toolState.activeTool = "eraser";
      this.toolState.readOnly = false;
    } else if (k === "l" || k === "s") {
      this.toolState.activeTool = "lasso";
      this.toolState.readOnly = false;
    } else if (k === "t") {
      this.toolState.activeTool = "text";
      this.toolState.readOnly = false;
    } else if (k === "r") {
      this.ruler.visible = !this.ruler.visible;
      this.markLiveDirty();
    } else {
      return;
    }
    this.updateCursorStyle();
    this.toolbar.sync();
  }
}

export function isSpenFile(file: TFile): boolean {
  return file.extension.toLowerCase() === SPEN_EXTENSION;
}
