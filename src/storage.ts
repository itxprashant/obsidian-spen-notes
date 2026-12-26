import type { Page, SpenDocument, SpenSettings, Stroke, StrokePoint } from "./types";
import { PAGE_PRESETS } from "./constants";
import { computeStrokeBBox, uid } from "./geometry";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function createEmptyPage(
  width: number,
  height: number,
  template?: Page["template"],
  bgColor?: string
): Page {
  return {
    id: uid("p"),
    width,
    height,
    template,
    bgColor,
    strokes: [],
    textBoxes: [],
    images: [],
  };
}

export function createNewDocument(
  title: string,
  settings: Pick<
    SpenSettings,
    "defaultPagePreset" | "defaultScrollMode" | "defaultTemplate" | "defaultBgColor"
  >
): SpenDocument {
  const preset = PAGE_PRESETS[settings.defaultPagePreset] ?? PAGE_PRESETS.tablet;
  const now = Date.now();
  return {
    version: 1,
    title,
    createdAt: now,
    updatedAt: now,
    scrollMode: settings.defaultScrollMode,
    pageWidth: preset.width,
    pageHeight: preset.height,
    defaultTemplate: settings.defaultTemplate,
    defaultBgColor: settings.defaultBgColor,
    pages: [createEmptyPage(preset.width, preset.height)],
  };
}

/**
 * Strip cached runtime fields (_bbox) and round coordinates for compact,
 * fast-syncing .spen JSON files.
 */
export function serializeDocument(doc: SpenDocument): string {
  const cleanStroke = (s: Stroke) => {
    const points = s.points.map((pt: StrokePoint) => {
      const compact: StrokePoint = {
        x: round2(pt.x),
        y: round2(pt.y),
        p: round3(pt.p),
      };
      if (pt.tx !== undefined && Math.abs(pt.tx) > 0.5) compact.tx = Math.round(pt.tx);
      if (pt.ty !== undefined && Math.abs(pt.ty) > 0.5) compact.ty = Math.round(pt.ty);
      return compact;
    });
    const out: Record<string, unknown> = {
      id: s.id,
      tool: s.tool,
      penType: s.penType,
      color: s.color,
      size: round2(s.size),
      opacity: round3(s.opacity),
      points,
    };
    if (s.shape) {
      out.shape = {
        kind: s.shape.kind,
        points: s.shape.points.map((pt) => ({ x: round2(pt.x), y: round2(pt.y) })),
        ...(s.shape.rotation ? { rotation: round3(s.shape.rotation) } : {}),
      };
    }
    if (s.straight) out.straight = true;
    return out;
  };

  const payload = {
    version: 1 as const,
    title: doc.title,
    createdAt: doc.createdAt,
    updatedAt: Date.now(),
    scrollMode: doc.scrollMode,
    pageWidth: doc.pageWidth,
    pageHeight: doc.pageHeight,
    defaultTemplate: doc.defaultTemplate,
    defaultBgColor: doc.defaultBgColor,
    pages: doc.pages.map((p) => ({
      id: p.id,
      width: Math.round(p.width),
      height: Math.round(p.height),
      ...(p.template ? { template: p.template } : {}),
      ...(p.bgColor ? { bgColor: p.bgColor } : {}),
      strokes: p.strokes.map(cleanStroke),
      textBoxes: p.textBoxes,
      images: p.images,
      ...(p.pdfBackground ? { pdfBackground: p.pdfBackground } : {}),
    })),
  };

  return JSON.stringify(payload);
}

export function deserializeDocument(raw: string, fallbackTitle: string): SpenDocument {
  if (!raw || !raw.trim()) {
    const preset = PAGE_PRESETS.tablet;
    const now = Date.now();
    return {
      version: 1,
      title: fallbackTitle,
      createdAt: now,
      updatedAt: now,
      scrollMode: "pages",
      pageWidth: preset.width,
      pageHeight: preset.height,
      defaultTemplate: "ruled-medium",
      defaultBgColor: "#FFFFFF",
      pages: [createEmptyPage(preset.width, preset.height)],
    };
  }

  const parsed = JSON.parse(raw) as Partial<SpenDocument>;
  const preset = PAGE_PRESETS.tablet;
  const now = Date.now();
  const pageWidth = Number(parsed.pageWidth) || preset.width;
  const pageHeight = Number(parsed.pageHeight) || preset.height;

  const pages: Page[] =
    Array.isArray(parsed.pages) && parsed.pages.length > 0
      ? parsed.pages.map((p) => {
          const strokes: Stroke[] = Array.isArray(p.strokes)
            ? p.strokes.map((s) => {
                const st: Stroke = {
                  id: s.id || uid("s"),
                  tool: s.tool === "highlighter" ? "highlighter" : "pen",
                  penType: s.penType || "fountain",
                  color: s.color || "#111827",
                  size: Number(s.size) || 3,
                  opacity: s.opacity !== undefined ? Number(s.opacity) : 1,
                  points: Array.isArray(s.points) ? s.points : [],
                  shape: s.shape,
                  straight: s.straight,
                };
                computeStrokeBBox(st);
                return st;
              })
            : [];
          return {
            id: p.id || uid("p"),
            width: Number(p.width) || pageWidth,
            height: Number(p.height) || pageHeight,
            template: p.template,
            bgColor: p.bgColor,
            strokes,
            textBoxes: Array.isArray(p.textBoxes) ? p.textBoxes : [],
            images: Array.isArray(p.images) ? p.images : [],
            pdfBackground: p.pdfBackground,
          };
        })
      : [createEmptyPage(pageWidth, pageHeight)];

  return {
    version: 1,
    title: parsed.title || fallbackTitle,
    createdAt: Number(parsed.createdAt) || now,
    updatedAt: Number(parsed.updatedAt) || now,
    scrollMode: parsed.scrollMode === "infinite" ? "infinite" : "pages",
    pageWidth,
    pageHeight,
    defaultTemplate: parsed.defaultTemplate || "ruled-medium",
    defaultBgColor: parsed.defaultBgColor || "#FFFFFF",
    pages,
  };
}
