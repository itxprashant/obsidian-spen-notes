import { adaptInkColor, adaptPaperColor, isDarkColor } from "./constants";
import type {
  DetectedShape,
  ImageItem,
  Page,
  PageTemplate,
  Point2D,
  RulerState,
  SelectionState,
  Stroke,
  StrokePoint,
  TextBox,
} from "./types";

const imageCache = new Map<string, HTMLImageElement>();
const loadingImages = new Set<string>();
let pencilGrainCanvas: HTMLCanvasElement | null = null;

function getPencilGrainPattern(ctx: CanvasRenderingContext2D, color: string): CanvasPattern | null {
  if (typeof document === "undefined") return null;
  if (!pencilGrainCanvas) {
    pencilGrainCanvas = document.createElement("canvas");
    pencilGrainCanvas.width = 64;
    pencilGrainCanvas.height = 64;
    const pctx = pencilGrainCanvas.getContext("2d");
    if (pctx) {
      // Deterministic graphite grain speckles
      let seed = 4219;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
      };
      const img = pctx.createImageData(64, 64);
      for (let i = 0; i < 64 * 64; i++) {
        const v = rand();
        // Fine paper-tooth graphite texture (no big dots!)
        const alpha = v < 0.35 ? 0 : Math.floor((v - 0.35) * 260);
        img.data[i * 4] = 20;
        img.data[i * 4 + 1] = 20;
        img.data[i * 4 + 2] = 24;
        img.data[i * 4 + 3] = Math.min(220, alpha);
      }
      pctx.putImageData(img, 0, 0);
    }
  }
  // Colorize tile into a temporary pattern canvas cached? Simple fast stamp approach below
  void color;
  return ctx.createPattern(pencilGrainCanvas, "repeat");
}

export function preloadImage(src: string, onLoad?: () => void): HTMLImageElement | null {
  const existing = imageCache.get(src);
  if (existing && existing.complete && existing.naturalWidth > 0) return existing;
  if (loadingImages.has(src)) return null;
  loadingImages.add(src);
  const img = new Image();
  img.onload = () => {
    imageCache.set(src, img);
    loadingImages.delete(src);
    onLoad?.();
  };
  img.onerror = () => {
    loadingImages.delete(src);
  };
  img.src = src;
  return null;
}

export interface RenderOptions {
  darkModeUi: boolean;
  darkModeAdapt: boolean;
  onImageLoad?: () => void;
  /** Skip page background fill (useful for transparent SVG/overlay) */
  transparentBg?: boolean;
  /** Force specific background override */
  overrideBg?: string;
}

export function getEffectivePaperColor(
  page: Page,
  defaultBg: string,
  darkModeUi: boolean,
  darkModeAdapt: boolean
): string {
  const raw = page.bgColor || defaultBg || "#FFFFFF";
  return adaptPaperColor(raw, darkModeUi, darkModeAdapt);
}

/**
 * Draw paper background color + crisp vector template lines/dots/Cornell/checklist.
 */
export function drawPageTemplate(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  template: PageTemplate,
  bgColor: string
): void {
  const dark = isDarkColor(bgColor);
  const lineMajor = dark ? "rgba(255,255,255,0.14)" : "rgba(30,41,59,0.16)";
  const lineMinor = dark ? "rgba(255,255,255,0.08)" : "rgba(30,41,59,0.09)";
  const marginLine = dark ? "rgba(248,113,113,0.36)" : "rgba(239,68,68,0.4)";
  const dotColor = dark ? "rgba(255,255,255,0.22)" : "rgba(30,41,59,0.24)";

  ctx.save();
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);

  if (template === "blank") {
    ctx.restore();
    return;
  }

  ctx.lineWidth = 1;

  if (
    template === "ruled-narrow" ||
    template === "ruled-medium" ||
    template === "ruled-wide" ||
    template === "ruled-margin"
  ) {
    const gap =
      template === "ruled-narrow"
        ? 26
        : template === "ruled-wide"
          ? 44
          : 34;
    const topPad = template === "ruled-margin" ? 84 : 56;
    ctx.strokeStyle = lineMinor;
    ctx.beginPath();
    for (let y = topPad; y < height - 24; y += gap) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();

    if (template === "ruled-margin") {
      // Double header line like classic notebook
      ctx.strokeStyle = lineMajor;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(topPad - gap) + 0.5);
      ctx.lineTo(width, Math.round(topPad - gap) + 0.5);
      ctx.stroke();

      ctx.strokeStyle = marginLine;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      const mx = Math.round(84) + 0.5;
      ctx.moveTo(mx, 0);
      ctx.lineTo(mx, height);
      ctx.stroke();
    }
  } else if (template === "grid-small" || template === "grid-medium") {
    const step = template === "grid-small" ? 20 : 30;
    ctx.strokeStyle = lineMinor;
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
    for (let y = step; y < height; y += step) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();
  } else if (template === "grid-engineering") {
    const step = 16;
    ctx.strokeStyle = lineMinor;
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      if ((Math.round(x / step) % 5) === 0) continue;
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
    for (let y = step; y < height; y += step) {
      if ((Math.round(y / step) % 5) === 0) continue;
      const py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();

    ctx.strokeStyle = lineMajor;
    ctx.beginPath();
    for (let x = step * 5; x < width; x += step * 5) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
    for (let y = step * 5; y < height; y += step * 5) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();
  } else if (template === "dotted") {
    const step = 28;
    ctx.fillStyle = dotColor;
    for (let y = step; y < height - 10; y += step) {
      for (let x = step; x < width - 10; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (template === "cornell") {
    const headerY = 96;
    const summaryY = height - 180;
    const cueX = Math.round(width * 0.27) + 0.5;

    ctx.strokeStyle = lineMinor;
    ctx.beginPath();
    for (let y = headerY + 34; y < summaryY - 8; y += 34) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(cueX, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();

    ctx.strokeStyle = dark ? "rgba(96,165,250,0.4)" : "rgba(59,130,246,0.45)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, headerY + 0.5);
    ctx.lineTo(width, headerY + 0.5);
    ctx.moveTo(cueX, headerY + 0.5);
    ctx.lineTo(cueX, summaryY + 0.5);
    ctx.moveTo(0, summaryY + 0.5);
    ctx.lineTo(width, summaryY + 0.5);
    ctx.stroke();

    ctx.fillStyle = dark ? "rgba(255,255,255,0.28)" : "rgba(100,116,139,0.5)";
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.fillText("TOPIC / DATE", 24, 32);
    ctx.fillText("CUES", 24, headerY + 24);
    ctx.fillText("NOTES", cueX + 20, headerY + 24);
    ctx.fillText("SUMMARY", 24, summaryY + 24);
  } else if (template === "checklist") {
    const gap = 38;
    const topPad = 60;
    ctx.strokeStyle = lineMinor;
    for (let y = topPad; y < height - 30; y += gap) {
      const py = Math.round(y) + 0.5;
      ctx.beginPath();
      ctx.moveTo(32, py);
      ctx.lineTo(width - 32, py);
      ctx.stroke();

      ctx.strokeStyle = lineMajor;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.roundRect(38, py - 24, 16, 16, 4);
      ctx.stroke();
      ctx.strokeStyle = lineMinor;
      ctx.lineWidth = 1;
    }
  }

  ctx.restore();
}

/**
 * Draw a single stroke (supports all 5 Samsung Notes pens + highlighter + snapped shapes).
 */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  effectiveBg: string,
  darkModeAdapt: boolean
): void {
  const darkPaper = isDarkColor(effectiveBg);
  const color =
    stroke.tool === "highlighter"
      ? stroke.color
      : adaptInkColor(stroke.color, darkModeAdapt && darkPaper);

  ctx.save();

  if (stroke.tool === "highlighter") {
    ctx.globalAlpha = stroke.opacity;
    ctx.globalCompositeOperation = darkPaper ? "source-over" : "multiply";
    if (darkPaper) {
      ctx.globalAlpha = Math.min(0.45, stroke.opacity * 0.85);
    }
  } else {
    ctx.globalAlpha = stroke.opacity;
  }

  if (stroke.shape) {
    drawShape(ctx, stroke.shape, color, stroke.size, stroke.tool === "highlighter");
    ctx.restore();
    return;
  }

  const pts = stroke.points;
  if (pts.length === 0) {
    ctx.restore();
    return;
  }

  if (stroke.tool === "highlighter") {
    drawHighlighterPath(ctx, pts, color, stroke.size);
    ctx.restore();
    return;
  }

  switch (stroke.penType) {
    case "ballpoint":
      drawBallpoint(ctx, pts, color, stroke.size);
      break;
    case "fountain":
      drawVariableWidthPen(ctx, pts, color, stroke.size, 0.36, 1.32, 0.88);
      break;
    case "brush":
      drawVariableWidthPen(ctx, pts, color, stroke.size, 0.18, 1.68, 1.05);
      break;
    case "calligraphy":
      drawCalligraphyNib(ctx, pts, color, stroke.size);
      break;
    case "pencil":
      drawPencil(ctx, pts, color, stroke.size, stroke.opacity);
      break;
    default:
      drawBallpoint(ctx, pts, color, stroke.size);
  }

  ctx.restore();
}

function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: DetectedShape,
  color: string,
  size: number,
  isHighlighter: boolean
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = isHighlighter ? "butt" : "round";
  ctx.lineJoin = "round";

  const pts = shape.points;
  ctx.beginPath();
  if (shape.kind === "line" && pts.length >= 2) {
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
  } else if (shape.kind === "arrow" && pts.length >= 2) {
    const [a, b] = pts;
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const headLen = Math.max(10, size * 4);
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - headLen * Math.cos(ang - 0.45), b.y - headLen * Math.sin(ang - 0.45));
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - headLen * Math.cos(ang + 0.45), b.y - headLen * Math.sin(ang + 0.45));
  } else if ((shape.kind === "rect" || shape.kind === "roundRect") && pts.length >= 2) {
    const x = Math.min(pts[0].x, pts[1].x);
    const y = Math.min(pts[0].y, pts[1].y);
    const w = Math.abs(pts[1].x - pts[0].x);
    const h = Math.abs(pts[1].y - pts[0].y);
    if (shape.kind === "roundRect") {
      ctx.roundRect(x, y, w, h, Math.min(14, Math.min(w, h) * 0.2));
    } else {
      ctx.rect(x, y, w, h);
    }
  } else if (shape.kind === "ellipse" && pts.length >= 2) {
    const cx = (pts[0].x + pts[1].x) / 2;
    const cy = (pts[0].y + pts[1].y) / 2;
    const rx = Math.abs(pts[1].x - pts[0].x) / 2;
    const ry = Math.abs(pts[1].y - pts[0].y) / 2;
    ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
  } else if (shape.kind === "triangle" && pts.length >= 3) {
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.closePath();
  }
  ctx.stroke();
}

function drawHighlighterPath(
  ctx: CanvasRenderingContext2D,
  pts: StrokePoint[],
  color: string,
  size: number
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = "butt";
  ctx.lineJoin = "round";

  if (pts.length === 1) {
    ctx.fillStyle = color;
    ctx.fillRect(pts[0].x - size * 0.25, pts[0].y - size * 0.5, size * 0.5, size);
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) * 0.5;
    const my = (pts[i].y + pts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

function drawBallpoint(
  ctx: CanvasRenderingContext2D,
  pts: StrokePoint[],
  color: string,
  size: number
): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, Math.max(0.6, size * 0.5), 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Slight pressure-responsive ballpoint width (±14%)
  const avgP = pts.reduce((a, p) => a + p.p, 0) / pts.length;
  ctx.lineWidth = Math.max(0.7, size * (0.88 + avgP * 0.26));

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) * 0.5;
    const my = (pts[i].y + pts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

/**
 * Variable-width smooth ink ribbon (used for Fountain Pen & Calligraphy Brush).
 * Builds left/right offset contours around the spine and fills with crisp curves.
 */
function drawVariableWidthPen(
  ctx: CanvasRenderingContext2D,
  pts: StrokePoint[],
  color: string,
  baseSize: number,
  minFactor: number,
  maxFactor: number,
  pressureExp: number
): void {
  ctx.fillStyle = color;
  const n = pts.length;
  if (n === 1) {
    const r = Math.max(0.6, baseSize * 0.5 * (minFactor + (maxFactor - minFactor) * pts[0].p));
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  const radii: number[] = new Array(n);
  let prevR = baseSize * 0.5 * (minFactor + (maxFactor - minFactor) * Math.pow(Math.max(0.05, Math.min(1, pts[0].p)), pressureExp));
  for (let i = 0; i < n; i++) {
    const p = Math.max(0.04, Math.min(1, pts[i].p || 0.5));
    let target = baseSize * 0.5 * (minFactor + (maxFactor - minFactor) * Math.pow(p, pressureExp));
    // Gentle taper at start and end for natural fountain/brush feel
    if (i === 0 && n > 3) target *= 0.65;
    if (i === n - 1 && n > 3) target *= 0.58;
    // Smooth radius transitions so there's zero blobbing
    prevR = prevR * 0.45 + target * 0.55;
    radii[i] = Math.max(0.45, prevR);
  }

  const left: Point2D[] = [];
  const right: Point2D[] = [];

  for (let i = 0; i < n; i++) {
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(n - 1, i + 1)];
    let dx = pNext.x - pPrev.x;
    let dy = pNext.y - pPrev.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) {
      dx = 1;
      dy = 0;
    } else {
      dx /= len;
      dy /= len;
    }
    const nx = -dy;
    const ny = dx;
    const r = radii[i];
    left.push({ x: pts[i].x + nx * r, y: pts[i].y + ny * r });
    right.push({ x: pts[i].x - nx * r, y: pts[i].y - ny * r });
  }

  ctx.beginPath();
  ctx.moveTo(left[0].x, left[0].y);
  for (let i = 1; i < n - 1; i++) {
    const mx = (left[i].x + left[i + 1].x) * 0.5;
    const my = (left[i].y + left[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(left[i].x, left[i].y, mx, my);
  }
  ctx.lineTo(left[n - 1].x, left[n - 1].y);

  // Smooth rounded end cap connected directly into contour
  const last = pts[n - 1];
  const prevEnd = pts[n - 2];
  const endAng = Math.atan2(last.y - prevEnd.y, last.x - prevEnd.x);
  ctx.arc(last.x, last.y, radii[n - 1], endAng + Math.PI / 2, endAng - Math.PI / 2, true);

  for (let i = n - 2; i >= 1; i--) {
    const mx = (right[i].x + right[i - 1].x) * 0.5;
    const my = (right[i].y + right[i - 1].y) * 0.5;
    ctx.quadraticCurveTo(right[i].x, right[i].y, mx, my);
  }
  ctx.lineTo(right[0].x, right[0].y);

  // Smooth rounded start cap connected directly into contour
  const first = pts[0];
  const nextStart = pts[1];
  const startAng = Math.atan2(nextStart.y - first.y, nextStart.x - first.x);
  ctx.arc(first.x, first.y, radii[0], startAng - Math.PI / 2, startAng + Math.PI / 2, true);

  ctx.closePath();
  ctx.fill();
}

/**
 * Authentic flat-chisel calligraphy nib (~38° angle, modulated gently by S Pen tilt).
 */
function drawCalligraphyNib(
  ctx: CanvasRenderingContext2D,
  pts: StrokePoint[],
  color: string,
  baseSize: number
): void {
  ctx.fillStyle = color;
  const baseAngle = (-38 * Math.PI) / 180;

  if (pts.length === 1) {
    const p = pts[0];
    const half = baseSize * 0.55 * (0.65 + 0.55 * (p.p || 0.5));
    const dx = Math.cos(baseAngle) * half;
    const dy = Math.sin(baseAngle) * half;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.2, baseSize * 0.16);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(p.x - dx, p.y - dy);
    ctx.lineTo(p.x + dx, p.y + dy);
    ctx.stroke();
    return;
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const pa = 0.6 + 0.55 * (a.p || 0.5);
    const pb = 0.6 + 0.55 * (b.p || 0.5);

    const angA =
      a.tx !== undefined && a.ty !== undefined && (Math.abs(a.tx) > 8 || Math.abs(a.ty) > 8)
        ? baseAngle + (a.tx * 0.004)
        : baseAngle;
    const angB =
      b.tx !== undefined && b.ty !== undefined && (Math.abs(b.tx) > 8 || Math.abs(b.ty) > 8)
        ? baseAngle + (b.tx * 0.004)
        : baseAngle;

    const ha = baseSize * 0.55 * pa;
    const hb = baseSize * 0.55 * pb;

    const dax = Math.cos(angA) * ha;
    const day = Math.sin(angA) * ha;
    const dbx = Math.cos(angB) * hb;
    const dby = Math.sin(angB) * hb;

    ctx.beginPath();
    ctx.moveTo(a.x - dax, a.y - day);
    ctx.lineTo(a.x + dax, a.y + day);
    ctx.lineTo(b.x + dbx, b.y + dby);
    ctx.lineTo(b.x - dbx, b.y - dby);
    ctx.closePath();
    ctx.fill();
  }
}

/**
 * Authentic tilt-and-pressure-sensitive graphite pencil!
 * Tilting the S Pen sideways widens the stroke and softens alpha like shading on real paper.
 */
function drawPencil(
  ctx: CanvasRenderingContext2D,
  pts: StrokePoint[],
  color: string,
  baseSize: number,
  baseOpacity: number
): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const grain = getPencilGrainPattern(ctx, color);

  if (pts.length === 1) {
    const p = pts[0];
    const tilt = Math.hypot(p.tx || 0, p.ty || 0);
    const tiltFactor = tilt > 22 ? 1 + (tilt - 22) / 38 : 1;
    ctx.fillStyle = color;
    ctx.globalAlpha = baseOpacity * (0.28 + 0.55 * (p.p || 0.5)) / Math.sqrt(tiltFactor);
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.7, baseSize * 0.55 * tiltFactor), 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Draw crisp graphite core as a single smooth quadratic stroke (zero polka-dot segment overlap!)
  ctx.strokeStyle = color;
  let tiltSum = 0;
  let pSum = 0;
  for (let i = 0; i < pts.length; i++) {
    tiltSum += Math.hypot(pts[i].tx || 0, pts[i].ty || 0);
    pSum += pts[i].p || 0.5;
  }
  const avgTilt = tiltSum / pts.length;
  const avgP = pSum / pts.length;
  const shading = avgTilt > 20 ? 1 + Math.min(2.0, (avgTilt - 20) / 28) : 1;

  // Fine continuous textured graphite pass
  ctx.globalAlpha = Math.max(0.18, Math.min(0.88, baseOpacity * (0.34 + 0.54 * avgP) / Math.pow(shading, 0.28)));
  ctx.lineWidth = Math.max(0.9, baseSize * (0.72 + 0.58 * avgP) * shading);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) * 0.5;
    const my = (pts[i].y + pts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
  ctx.stroke();

  // Subtle tooth grain pass inside the graphite stroke
  if (grain) {
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.globalAlpha = 0.26;
    ctx.strokeStyle = grain;
    ctx.lineWidth = Math.max(1.2, baseSize * (0.75 + 0.6 * avgP) * shading);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) * 0.5;
      const my = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Draw an image item (PDF background or pasted/inserted image).
 */
export function drawImageItem(
  ctx: CanvasRenderingContext2D,
  item: ImageItem,
  onImageLoad?: () => void
): void {
  const img = preloadImage(item.src, onImageLoad);
  if (!img) {
    // Subtle placeholder while decoding
    ctx.save();
    ctx.fillStyle = "rgba(148,163,184,0.16)";
    ctx.fillRect(item.x, item.y, item.width, item.height);
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.globalAlpha = item.opacity ?? 1;
  if (item.rotation) {
    const cx = item.x + item.width / 2;
    const cy = item.y + item.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate(item.rotation);
    ctx.drawImage(img, -item.width / 2, -item.height / 2, item.width, item.height);
  } else {
    ctx.drawImage(img, item.x, item.y, item.width, item.height);
  }
  ctx.restore();
}

/**
 * Draw a text box or sticky note directly on canvas (so exports & thumbnails match 1:1!).
 */
export function drawTextBox(
  ctx: CanvasRenderingContext2D,
  tb: TextBox,
  effectiveBg: string,
  darkModeAdapt: boolean
): void {
  ctx.save();
  const darkPaper = isDarkColor(effectiveBg);
  const cx = tb.x + tb.width / 2;
  const estH = tb.height || tb.fontSize * 2;
  if (tb.rotation) {
    ctx.translate(cx, tb.y + estH / 2);
    ctx.rotate(tb.rotation);
    ctx.translate(-cx, -(tb.y + estH / 2));
  }

  const padX = tb.bgColor ? 14 : 4;
  const padY = tb.bgColor ? 12 : 4;

  // Word-wrap lines
  const weight = tb.bold ? "700" : "400";
  const style = tb.italic ? "italic" : "normal";
  ctx.font = `${style} ${weight} ${tb.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.textBaseline = "top";

  const maxLineW = Math.max(24, tb.width - padX * 2);
  const wrapped: string[] = [];
  for (const para of tb.text.split("\n")) {
    if (!para) {
      wrapped.push("");
      continue;
    }
    const words = para.split(" ");
    let line = "";
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxLineW && line) {
        wrapped.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    wrapped.push(line);
  }

  const lineH = tb.fontSize * 1.42;
  const totalH = Math.max(tb.height ?? 0, wrapped.length * lineH + padY * 2);

  if (tb.bgColor) {
    ctx.shadowColor = "rgba(0,0,0,0.14)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = tb.bgColor;
    ctx.beginPath();
    ctx.roundRect(tb.x, tb.y, tb.width, totalH, 10);
    ctx.fill();
    ctx.shadowColor = "transparent";
  }

  ctx.fillStyle = tb.bgColor
    ? tb.color
    : adaptInkColor(tb.color, darkModeAdapt && darkPaper);
  ctx.textAlign = tb.align;

  let drawX = tb.x + padX;
  if (tb.align === "center") drawX = tb.x + tb.width / 2;
  else if (tb.align === "right") drawX = tb.x + tb.width - padX;

  for (let i = 0; i < wrapped.length; i++) {
    ctx.fillText(wrapped[i], drawX, tb.y + padY + i * lineH, maxLineW + 2);
  }
  ctx.restore();
}

/**
 * Render an entire page (template -> PDF bg -> behind-ink images -> highlighters -> ink -> front images -> text boxes).
 */
export function renderFullPage(
  ctx: CanvasRenderingContext2D,
  page: Page,
  defaultTemplate: PageTemplate,
  defaultBg: string,
  opts: RenderOptions
): void {
  const effectiveBg = opts.overrideBg
    ? opts.overrideBg
    : getEffectivePaperColor(page, defaultBg, opts.darkModeUi, opts.darkModeAdapt);

  if (!opts.transparentBg) {
    drawPageTemplate(
      ctx,
      page.width,
      page.height,
      page.template || defaultTemplate,
      effectiveBg
    );
  }

  // 1) PDF background page
  if (page.pdfBackground) {
    drawImageItem(ctx, page.pdfBackground, opts.onImageLoad);
  }

  // 2) Images placed behind ink
  for (const img of page.images) {
    if (img.behindInk) drawImageItem(ctx, img, opts.onImageLoad);
  }

  // 3) Highlighters (always beneath dark pen ink, just like Samsung Notes!)
  for (const s of page.strokes) {
    if (s.tool === "highlighter") {
      drawStroke(ctx, s, effectiveBg, opts.darkModeAdapt);
    }
  }

  // 4) Regular pen strokes
  for (const s of page.strokes) {
    if (s.tool !== "highlighter") {
      drawStroke(ctx, s, effectiveBg, opts.darkModeAdapt);
    }
  }

  // 5) Foreground images
  for (const img of page.images) {
    if (!img.behindInk) drawImageItem(ctx, img, opts.onImageLoad);
  }

  // 6) Text boxes & sticky notes
  for (const tb of page.textBoxes) {
    drawTextBox(ctx, tb, effectiveBg, opts.darkModeAdapt);
  }
}

/**
 * Draw Samsung Notes-style dashed selection bounding box with scale & rotation handles.
 */
export function drawSelectionOverlay(
  ctx: CanvasRenderingContext2D,
  sel: SelectionState,
  zoom: number
): void {
  const { minX, minY, maxX, maxY } = sel.bbox;
  const pad = 6 / zoom;
  const x = minX - pad;
  const y = minY - pad;
  const w = maxX - minX + pad * 2;
  const h = maxY - minY + pad * 2;
  const handleR = 6.5 / zoom;

  ctx.save();
  ctx.strokeStyle = "#3B82F6";
  ctx.lineWidth = 1.8 / zoom;
  ctx.setLineDash([6 / zoom, 4 / zoom]);
  ctx.fillStyle = "rgba(59, 130, 246, 0.06)";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 4 / zoom);
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);

  // Corner scale handles
  const corners = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = "#2563EB";
  ctx.lineWidth = 2 / zoom;
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, handleR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Rotation handle stalk on top center
  const rx = x + w / 2;
  const ry = y - 24 / zoom;
  ctx.beginPath();
  ctx.moveTo(rx, y);
  ctx.lineTo(rx, ry);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(rx, ry, handleR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

/**
 * Draw the crisp translucent Samsung Notes-style Ruler straightedge.
 */
export function drawRuler(
  ctx: CanvasRenderingContext2D,
  ruler: RulerState,
  darkUi: boolean
): void {
  if (!ruler.visible) return;
  const w = ruler.length;
  const h = 58;

  ctx.save();
  ctx.translate(ruler.x, ruler.y);
  ctx.rotate(ruler.angle);

  ctx.shadowColor = "rgba(0,0,0,0.22)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 4;

  ctx.fillStyle = darkUi ? "rgba(38,40,48,0.88)" : "rgba(255,255,255,0.88)";
  ctx.strokeStyle = darkUi ? "rgba(255,255,255,0.24)" : "rgba(15,23,42,0.22)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, 10);
  ctx.fill();
  ctx.stroke();
  ctx.shadowColor = "transparent";

  // Tick marks along top & bottom edges
  ctx.strokeStyle = darkUi ? "rgba(241,245,249,0.55)" : "rgba(30,41,59,0.55)";
  ctx.fillStyle = darkUi ? "rgba(241,245,249,0.75)" : "rgba(30,41,59,0.75)";
  ctx.font = "500 9px system-ui, sans-serif";
  ctx.textAlign = "center";

  const pxPerUnit = 10;
  const totalUnits = Math.floor((w - 28) / pxPerUnit);
  for (let i = 0; i <= totalUnits; i++) {
    const x = -w / 2 + 14 + i * pxPerUnit;
    const isMajor = i % 10 === 0;
    const isMid = i % 5 === 0;
    const tickH = isMajor ? 14 : isMid ? 9 : 5;
    ctx.lineWidth = isMajor ? 1.2 : 0.8;
    ctx.beginPath();
    ctx.moveTo(x, -h / 2);
    ctx.lineTo(x, -h / 2 + tickH);
    ctx.moveTo(x, h / 2);
    ctx.lineTo(x, h / 2 - tickH);
    ctx.stroke();
    if (isMajor && i > 0 && i < totalUnits) {
      ctx.fillText(String(i / 10), x, -h / 2 + 23);
    }
  }

  // Angle pill in center
  const deg = Math.round((((ruler.angle * 180) / Math.PI) % 360 + 360) % 360);
  const displayDeg = deg > 180 ? deg - 360 : deg;
  ctx.fillStyle = darkUi ? "rgba(59,130,246,0.22)" : "rgba(59,130,246,0.12)";
  ctx.beginPath();
  ctx.roundRect(-24, -10, 48, 20, 10);
  ctx.fill();
  ctx.fillStyle = darkUi ? "#93C5FD" : "#2563EB";
  ctx.font = "700 11px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText(`${displayDeg}°`, 0, 0.5);

  ctx.restore();
}
