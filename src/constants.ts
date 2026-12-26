import type { PageTemplate, PenPreset, PenType, SpenSettings } from "./types";

export const VIEW_TYPE_SPEN = "spen-notes-view";
export const SPEN_EXTENSION = "spen";

export const PAGE_PRESETS = {
  // Logical CSS px coordinates (matches crisp 1:1 tablet writing feel)
  a4: { label: "A4 Portrait", width: 840, height: 1188 },
  letter: { label: "Letter", width: 850, height: 1100 },
  tablet: { label: "Tab S10 Lite", width: 880, height: 1240 },
} as const;

export const PAPER_COLORS = [
  { id: "white", label: "Pure White", hex: "#FFFFFF", dark: false },
  { id: "ivory", label: "Warm Ivory", hex: "#FAF7F0", dark: false },
  { id: "cream", label: "Soft Cream", hex: "#FFF9E6", dark: false },
  { id: "mint", label: "Sage Tint", hex: "#F1F7F3", dark: false },
  { id: "slate", label: "Cool Slate", hex: "#EFF3F8", dark: false },
  { id: "charcoal", label: "Charcoal", hex: "#1E1F22", dark: true },
  { id: "midnight", label: "Midnight", hex: "#111318", dark: true },
  { id: "oled", label: "OLED Black", hex: "#000000", dark: true },
] as const;

export const PAGE_TEMPLATES: Array<{
  id: PageTemplate;
  label: string;
}> = [
  { id: "blank", label: "Blank" },
  { id: "ruled-narrow", label: "Narrow Ruled" },
  { id: "ruled-medium", label: "Medium Ruled" },
  { id: "ruled-wide", label: "Wide Ruled" },
  { id: "ruled-margin", label: "Ruled + Margin" },
  { id: "grid-small", label: "Small Grid" },
  { id: "grid-medium", label: "Medium Grid" },
  { id: "grid-engineering", label: "Engineering" },
  { id: "dotted", label: "Dotted" },
  { id: "cornell", label: "Cornell" },
  { id: "checklist", label: "Checklist" },
];

export const PEN_META: Record<
  PenType,
  { label: string; minSize: number; maxSize: number; defaultSize: number }
> = {
  fountain: { label: "Fountain", minSize: 1, maxSize: 24, defaultSize: 3.2 },
  calligraphy: { label: "Calligraphy", minSize: 2, maxSize: 30, defaultSize: 6.0 },
  ballpoint: { label: "Ballpoint", minSize: 1, maxSize: 18, defaultSize: 2.5 },
  pencil: { label: "Pencil", minSize: 1, maxSize: 28, defaultSize: 3.5 },
  brush: { label: "Brush", minSize: 2, maxSize: 40, defaultSize: 8.0 },
};

export const PEN_COLORS = [
  "#111827", // Deep ink black
  "#1D4ED8", // Classic royal blue
  "#DC2626", // Crimson red
  "#059669", // Emerald green
  "#7C3AED", // Violet
  "#D97706", // Amber
  "#0891B2", // Teal
  "#DB2777", // Berry pink
  "#4B5563", // Graphite gray
  "#78350F", // Sepia brown
  "#F8FAFC", // Chalk white (for dark paper!)
  "#FACC15", // Bright yellow (for dark paper!)
];

export const HIGHLIGHTER_COLORS = [
  "#FFE600", // Classic yellow
  "#7CEB8E", // Mint green
  "#7DD3FC", // Sky blue
  "#F9A8D4", // Soft pink
  "#FDBA74", // Peach orange
  "#C4B5FD", // Lavender
  "#FDA4AF", // Coral
  "#A3E635", // Lime
];

export const STICKY_NOTE_COLORS = [
  "#FEF08A", // Yellow
  "#BBF7D0", // Green
  "#BFDBFE", // Blue
  "#FBCFE8", // Pink
  "#FED7AA", // Orange
  "#E9D5FF", // Purple
];

export const DEFAULT_FAVORITES: PenPreset[] = [
  {
    id: "fav-fountain-black",
    tool: "pen",
    penType: "fountain",
    color: "#111827",
    size: 3.0,
    opacity: 1,
  },
  {
    id: "fav-ballpoint-blue",
    tool: "pen",
    penType: "ballpoint",
    color: "#1D4ED8",
    size: 2.4,
    opacity: 1,
  },
  {
    id: "fav-fountain-red",
    tool: "pen",
    penType: "fountain",
    color: "#DC2626",
    size: 2.8,
    opacity: 1,
  },
  {
    id: "fav-pencil-gray",
    tool: "pen",
    penType: "pencil",
    color: "#374151",
    size: 4.0,
    opacity: 0.9,
  },
  {
    id: "fav-highlighter-yellow",
    tool: "highlighter",
    penType: "calligraphy",
    color: "#FFE600",
    size: 22,
    opacity: 0.42,
  },
];

export const DEFAULT_SETTINGS: SpenSettings = {
  defaultFolder: "S Pen Notes",
  defaultTemplate: "ruled-medium",
  defaultBgColor: "#FFFFFF",
  defaultScrollMode: "pages",
  defaultPagePreset: "tablet",
  defaultPenType: "fountain",
  defaultPenColor: "#111827",
  defaultPenSize: 3.0,
  fingerDrawingDefault: false,
  spenButtonAction: "eraser",
  snapToShape: true,
  darkModeAdapt: true,
  autoSaveMs: 600,
  showHoverCursor: true,
  twoFingerUndo: true,
  threeFingerRedo: true,
  favorites: DEFAULT_FAVORITES,
  quickColors: ["#111827", "#1D4ED8", "#DC2626"],
  toolbarDock: "top",
  floatingPos: null,
};

export function isDarkColor(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6 && clean.length !== 3) return false;
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  // Relative luminance
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.45;
}

/**
 * Samsung Notes "Adjust color in dark mode" mapping:
 * Flips dark ink on white paper to crisp readable light ink on dark paper (and vice-versa)
 * without mutating the underlying saved color!
 */
export function adaptInkColor(hex: string, adaptForDarkPaper: boolean): string {
  if (!adaptForDarkPaper) return hex;
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }

  // Only invert dark/neutral inks or very light inks so vivid colors stay recognizable
  const newL = l < 0.55 ? Math.min(0.94, 1 - l * 0.88) : l;
  const newS = s < 0.15 ? s : Math.min(0.95, s * 1.05);

  const hue2rgb = (p: number, q: number, t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = newL < 0.5 ? newL * (1 + newS) : newL + newS - newL * newS;
  const p = 2 * newL - q;
  const rr = Math.round(hue2rgb(p, q, h + 1 / 3) * 255);
  const gg = Math.round(hue2rgb(p, q, h) * 255);
  const bb = Math.round(hue2rgb(p, q, h - 1 / 3) * 255);
  return `#${rr.toString(16).padStart(2, "0")}${gg
    .toString(16)
    .padStart(2, "0")}${bb.toString(16).padStart(2, "0")}`;
}

export function adaptPaperColor(hex: string, darkModeUi: boolean, adapt: boolean): string {
  if (!adapt || !darkModeUi) return hex;
  // Already dark paper? Leave as-is.
  if (isDarkColor(hex)) return hex;
  const lower = hex.toLowerCase();
  if (lower === "#ffffff") return "#1A1B1E";
  if (lower === "#faf7f0") return "#1E1C18";
  if (lower === "#fff9e6") return "#201E16";
  if (lower === "#f1f7f3") return "#161E19";
  if (lower === "#eff3f8") return "#161B22";
  return "#1A1B1E";
}
