import { PEN_COLORS, adaptInkColor, isDarkColor } from "../constants";
import { ICONS } from "../icons";
import { renderFullPage } from "../renderer";
import type { SpenDocument, TextBox } from "../types";

export interface PageSorterCallbacks {
  onJumpToPage: (index: number) => void;
  onAddPage: () => void;
  onDuplicatePage: (index: number) => void;
  onMovePage: (from: number, to: number) => void;
  onDeletePage: (index: number) => void;
  onClose: () => void;
  getDarkUi: () => boolean;
  getDarkAdapt: () => boolean;
}

/**
 * Samsung Notes-style right-side Page Sorter drawer with live thumbnails.
 */
export class PageSorterDrawer {
  private el: HTMLElement;
  private gridEl: HTMLElement;
  private cb: PageSorterCallbacks;
  private visible = false;

  constructor(root: HTMLElement, cb: PageSorterCallbacks) {
    this.cb = cb;
    this.el = root.createDiv({ cls: "spen-page-sorter is-hidden" });

    const head = this.el.createDiv({ cls: "spen-sorter-head" });
    head.createSpan({ cls: "spen-sorter-title", text: "Pages" });
    const actions = head.createDiv({ cls: "spen-sorter-head-actions" });

    const addBtn = actions.createEl("button", {
      cls: "spen-icon-btn",
      attr: { title: "Add page" },
    });
    addBtn.innerHTML = ICONS.plus;
    addBtn.addEventListener("click", () => this.cb.onAddPage());

    const closeBtn = actions.createEl("button", {
      cls: "spen-icon-btn",
      attr: { title: "Close" },
    });
    closeBtn.innerHTML = ICONS.close;
    closeBtn.addEventListener("click", () => this.hide());

    this.gridEl = this.el.createDiv({ cls: "spen-sorter-grid" });
  }

  isOpen(): boolean {
    return this.visible;
  }

  toggle(doc: SpenDocument, currentIdx: number): void {
    if (this.visible) {
      this.hide();
    } else {
      this.show(doc, currentIdx);
    }
  }

  show(doc: SpenDocument, currentIdx: number): void {
    this.visible = true;
    this.el.removeClass("is-hidden");
    this.render(doc, currentIdx);
  }

  hide(): void {
    this.visible = false;
    this.el.addClass("is-hidden");
    this.cb.onClose();
  }

  render(doc: SpenDocument, currentIdx: number): void {
    if (!this.visible) return;
    this.gridEl.empty();

    doc.pages.forEach((page, idx) => {
      const card = this.gridEl.createDiv({
        cls: `spen-thumb-card ${idx === currentIdx ? "is-active" : ""}`,
      });

      const thumbW = 148;
      const scale = thumbW / page.width;
      const thumbH = Math.round(page.height * scale);

      const canvas = card.createEl("canvas", {
        cls: "spen-thumb-canvas",
        attr: { width: String(thumbW * 2), height: String(thumbH * 2) },
      });
      canvas.style.width = `${thumbW}px`;
      canvas.style.height = `${thumbH}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(scale * 2, scale * 2);
        renderFullPage(ctx, page, doc.defaultTemplate, doc.defaultBgColor, {
          darkModeUi: this.cb.getDarkUi(),
          darkModeAdapt: this.cb.getDarkAdapt(),
        });
      }

      card.addEventListener("click", () => {
        this.cb.onJumpToPage(idx);
      });

      const bar = card.createDiv({ cls: "spen-thumb-bar" });
      bar.createSpan({ cls: "spen-thumb-num", text: `${idx + 1}` });

      const btns = bar.createDiv({ cls: "spen-thumb-btns" });
      if (idx > 0) {
        const up = btns.createEl("button", { attr: { title: "Move up" } });
        up.innerHTML = ICONS.chevronUp;
        up.addEventListener("click", (e) => {
          e.stopPropagation();
          this.cb.onMovePage(idx, idx - 1);
        });
      }
      if (idx < doc.pages.length - 1) {
        const dn = btns.createEl("button", { attr: { title: "Move down" } });
        dn.innerHTML = ICONS.chevronDown;
        dn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.cb.onMovePage(idx, idx + 1);
        });
      }
      const dup = btns.createEl("button", { attr: { title: "Duplicate" } });
      dup.innerHTML = ICONS.duplicate;
      dup.addEventListener("click", (e) => {
        e.stopPropagation();
        this.cb.onDuplicatePage(idx);
      });
      if (doc.pages.length > 1) {
        const del = btns.createEl("button", { cls: "is-danger", attr: { title: "Delete page" } });
        del.innerHTML = ICONS.trash;
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          this.cb.onDeletePage(idx);
        });
      }
    });
  }

  destroy(): void {
    this.el.remove();
  }
}

export interface SelectionBarCallbacks {
  onColorChange: (hex: string) => void;
  onThicknessDelta: (delta: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/**
 * Floating Samsung Notes mini action bar that hugs the active lasso selection.
 */
export class SelectionActionBar {
  private el: HTMLElement;
  private colorOpen = false;
  private colorsEl: HTMLElement;

  constructor(root: HTMLElement, cb: SelectionBarCallbacks) {
    this.el = root.createDiv({ cls: "spen-selection-bar is-hidden" });
    const row = this.el.createDiv({ cls: "spen-sel-row" });

    const colorBtn = row.createEl("button", {
      cls: "spen-sel-btn",
      attr: { title: "Change color" },
    });
    colorBtn.createSpan({ cls: "spen-sel-color-icon" });
    colorBtn.addEventListener("click", () => {
      this.colorOpen = !this.colorOpen;
      this.colorsEl.toggleClass("is-hidden", !this.colorOpen);
    });

    const thinBtn = row.createEl("button", {
      cls: "spen-sel-btn",
      attr: { title: "Thinner" },
      text: "A−",
    });
    thinBtn.addEventListener("click", () => cb.onThicknessDelta(-0.8));

    const thickBtn = row.createEl("button", {
      cls: "spen-sel-btn",
      attr: { title: "Thicker" },
      text: "A+",
    });
    thickBtn.addEventListener("click", () => cb.onThicknessDelta(0.8));

    const dupBtn = row.createEl("button", {
      cls: "spen-sel-btn",
      attr: { title: "Duplicate" },
    });
    dupBtn.innerHTML = ICONS.copy;
    dupBtn.addEventListener("click", () => cb.onDuplicate());

    const delBtn = row.createEl("button", {
      cls: "spen-sel-btn is-danger",
      attr: { title: "Delete" },
    });
    delBtn.innerHTML = ICONS.trash;
    delBtn.addEventListener("click", () => cb.onDelete());

    this.colorsEl = this.el.createDiv({ cls: "spen-sel-colors is-hidden" });
    for (const c of PEN_COLORS.slice(0, 8)) {
      const sw = this.colorsEl.createEl("button", { cls: "spen-color-swatch" });
      sw.style.background = c;
      sw.addEventListener("click", () => {
        cb.onColorChange(c);
        this.colorOpen = false;
        this.colorsEl.addClass("is-hidden");
      });
    }
  }

  showAt(screenX: number, screenY: number, containerW: number): void {
    this.el.removeClass("is-hidden");
    const w = this.el.offsetWidth || 220;
    const left = Math.max(10, Math.min(containerW - w - 10, screenX - w / 2));
    const top = Math.max(58, screenY - 54);
    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }

  hide(): void {
    this.el.addClass("is-hidden");
    this.colorOpen = false;
    this.colorsEl.addClass("is-hidden");
  }

  destroy(): void {
    this.el.remove();
  }
}

/**
 * Inline rich text box editor overlaid directly at the text box's exact screen coordinates.
 */
export class TextBoxEditor {
  private el: HTMLElement | null = null;

  open(
    root: HTMLElement,
    tb: TextBox,
    screenX: number,
    screenY: number,
    zoom: number,
    onCommit: (next: TextBox | null) => void
  ): void {
    this.close();
    const wrap = root.createDiv({ cls: "spen-text-editor-wrap" });
    wrap.style.left = `${Math.round(screenX)}px`;
    wrap.style.top = `${Math.round(screenY)}px`;
    wrap.style.width = `${Math.round(Math.max(180, tb.width * zoom))}px`;
    if (tb.bgColor) {
      wrap.style.background = tb.bgColor;
      wrap.addClass("is-sticky");
    }

    const bar = wrap.createDiv({ cls: "spen-text-editor-bar" });
    let bold = tb.bold;
    let italic = tb.italic;
    let fontSize = tb.fontSize;

    const bBtn = bar.createEl("button", { text: "B", cls: bold ? "is-active" : "" });
    const iBtn = bar.createEl("button", { text: "I", cls: italic ? "is-active" : "" });
    const smBtn = bar.createEl("button", { text: "−" });
    const szLbl = bar.createSpan({ text: `${fontSize}` });
    const lgBtn = bar.createEl("button", { text: "+" });
    const doneBtn = bar.createEl("button", { text: "Done", cls: "is-done" });

    const ta = wrap.createEl("textarea", {
      cls: "spen-text-editor-input",
      attr: { placeholder: "Type note…", rows: "3" },
    });
    ta.value = tb.text;

    const syncTaStyle = () => {
      ta.style.fontSize = `${Math.round(fontSize * zoom)}px`;
      ta.style.fontWeight = bold ? "700" : "400";
      ta.style.fontStyle = italic ? "italic" : "normal";
      const darkUi = document.body.classList.contains("theme-dark");
      ta.style.color = tb.bgColor
        ? "#111827"
        : darkUi && isDarkColor(tb.color)
          ? adaptInkColor(tb.color, true)
          : tb.color;
      szLbl.setText(`${fontSize}`);
    };
    syncTaStyle();

    bBtn.addEventListener("click", () => {
      bold = !bold;
      bBtn.toggleClass("is-active", bold);
      syncTaStyle();
      ta.focus();
    });
    iBtn.addEventListener("click", () => {
      italic = !italic;
      iBtn.toggleClass("is-active", italic);
      syncTaStyle();
      ta.focus();
    });
    smBtn.addEventListener("click", () => {
      fontSize = Math.max(10, fontSize - 2);
      syncTaStyle();
      ta.focus();
    });
    lgBtn.addEventListener("click", () => {
      fontSize = Math.min(72, fontSize + 2);
      syncTaStyle();
      ta.focus();
    });

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      const text = ta.value;
      this.close();
      if (!text.trim()) {
        onCommit(null);
      } else {
        onCommit({ ...tb, text, bold, italic, fontSize });
      }
    };

    doneBtn.addEventListener("click", finish);
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Escape") finish();
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) finish();
    });

    this.el = wrap;
    window.setTimeout(() => ta.focus(), 20);
  }

  close(): void {
    if (this.el) {
      this.el.remove();
      this.el = null;
    }
  }
}
