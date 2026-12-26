import { loadPdfJs } from "obsidian";
import { getEffectivePaperColor, renderFullPage } from "./renderer";
import type { Page, SpenDocument } from "./types";

/**
 * Render a single page to an offscreen canvas at the requested scale.
 */
export function renderPageToCanvas(
  doc: SpenDocument,
  page: Page,
  scale: number,
  darkModeUi: boolean,
  darkModeAdapt: boolean
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(page.width * scale);
  canvas.height = Math.round(page.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.scale(scale, scale);
  renderFullPage(ctx, page, doc.defaultTemplate, doc.defaultBgColor, {
    darkModeUi,
    darkModeAdapt,
  });
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, mime = "image/png", quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Failed to encode canvas image"))),
      mime,
      quality
    );
  });
}

function dataUrlToUint8(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(",")[1] || "";
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/**
 * Pure TypeScript multi-page PDF exporter (zero external dependencies!).
 * Embeds crisp 2x rendered JPEG images of every page with exact aspect ratios.
 * Works 100% offline on both Android Tab S10 Lite and Linux desktop.
 */
export function exportDocumentToPdfBytes(
  doc: SpenDocument,
  scale = 2,
  darkModeUi = false,
  darkModeAdapt = false
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const xref: number[] = [];

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.length;
  };
  const pushStr = (s: string) => pushBytes(encoder.encode(s));

  pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");

  // Render pages to JPEG bytes
  const pageImages = doc.pages.map((page) => {
    const canvas = renderPageToCanvas(doc, page, scale, darkModeUi, darkModeAdapt);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
    return {
      widthPt: page.width * 0.75, // 96dpi CSS px -> 72dpi PDF pt
      heightPt: page.height * 0.75,
      pixelW: canvas.width,
      pixelH: canvas.height,
      jpeg: dataUrlToUint8(dataUrl),
    };
  });

  // Object allocation:
  // 1: Catalog
  // 2: Pages root
  // Per page i: 3 objects => imageObj, contentObj, pageObj
  const totalPages = pageImages.length;
  const pageObjIds: number[] = [];
  for (let i = 0; i < totalPages; i++) {
    pageObjIds.push(3 + i * 3 + 2);
  }

  const startObj = (id: number) => {
    xref[id] = offset;
    pushStr(`${id} 0 obj\n`);
  };
  const endObj = () => pushStr("\nendobj\n");

  startObj(1);
  pushStr("<< /Type /Catalog /Pages 2 0 R >>");
  endObj();

  startObj(2);
  pushStr(`<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${totalPages} >>`);
  endObj();

  for (let i = 0; i < totalPages; i++) {
    const p = pageImages[i];
    const imgId = 3 + i * 3;
    const contentId = imgId + 1;
    const pageId = imgId + 2;

    startObj(imgId);
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${p.pixelW} /Height ${p.pixelH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`
    );
    pushBytes(p.jpeg);
    pushStr("\nendstream");
    endObj();

    const drawCmd = `q\n${p.widthPt.toFixed(2)} 0 0 ${p.heightPt.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    const drawBytes = encoder.encode(drawCmd);
    startObj(contentId);
    pushStr(`<< /Length ${drawBytes.length} >>\nstream\n`);
    pushBytes(drawBytes);
    pushStr("endstream");
    endObj();

    startObj(pageId);
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.widthPt.toFixed(2)} ${p.heightPt.toFixed(2)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    endObj();
  }

  const xrefOffset = offset;
  const maxObj = 2 + totalPages * 3;
  pushStr(`xref\n0 ${maxObj + 1}\n`);
  pushStr("0000000000 65535 f \n");
  for (let id = 1; id <= maxObj; id++) {
    const off = (xref[id] || 0).toString().padStart(10, "0");
    pushStr(`${off} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${maxObj + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  );

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Crisp vector SVG export of a single page (for clean diagrams in Markdown notes!).
 */
export function exportPageToSvg(
  doc: SpenDocument,
  page: Page,
  darkModeUi = false,
  darkModeAdapt = false
): string {
  const bg = getEffectivePaperColor(page, doc.defaultBgColor, darkModeUi, darkModeAdapt);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${page.width}" height="${page.height}" viewBox="0 0 ${page.width} ${page.height}">`,
    `<rect width="100%" height="100%" fill="${bg}"/>`,
  ];

  const ordered = [
    ...page.strokes.filter((s) => s.tool === "highlighter"),
    ...page.strokes.filter((s) => s.tool !== "highlighter"),
  ];

  for (const s of ordered) {
    const opacity = s.opacity < 0.99 ? ` opacity="${s.opacity.toFixed(2)}"` : "";
    if (s.shape) {
      const sh = s.shape;
      if (sh.kind === "line" && sh.points.length >= 2) {
        parts.push(
          `<line x1="${sh.points[0].x}" y1="${sh.points[0].y}" x2="${sh.points[1].x}" y2="${sh.points[1].y}" stroke="${s.color}" stroke-width="${s.size}" stroke-linecap="round"${opacity}/>`
        );
      } else if ((sh.kind === "rect" || sh.kind === "roundRect") && sh.points.length >= 2) {
        const x = Math.min(sh.points[0].x, sh.points[1].x);
        const y = Math.min(sh.points[0].y, sh.points[1].y);
        const w = Math.abs(sh.points[1].x - sh.points[0].x);
        const h = Math.abs(sh.points[1].y - sh.points[0].y);
        parts.push(
          `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${s.color}" stroke-width="${s.size}"${opacity}/>`
        );
      } else if (sh.kind === "ellipse" && sh.points.length >= 2) {
        const cx = (sh.points[0].x + sh.points[1].x) / 2;
        const cy = (sh.points[0].y + sh.points[1].y) / 2;
        const rx = Math.abs(sh.points[1].x - sh.points[0].x) / 2;
        const ry = Math.abs(sh.points[1].y - sh.points[0].y) / 2;
        parts.push(
          `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${s.color}" stroke-width="${s.size}"${opacity}/>`
        );
      } else if (sh.kind === "triangle" && sh.points.length >= 3) {
        const d = sh.points.map((p) => `${p.x},${p.y}`).join(" ");
        parts.push(
          `<polygon points="${d}" fill="none" stroke="${s.color}" stroke-width="${s.size}" stroke-linejoin="round"${opacity}/>`
        );
      }
      continue;
    }

    if (s.points.length === 0) continue;
    const cap = s.tool === "highlighter" ? "butt" : "round";
    if (s.points.length === 1) {
      parts.push(
        `<circle cx="${s.points[0].x}" cy="${s.points[0].y}" r="${s.size / 2}" fill="${s.color}"${opacity}/>`
      );
      continue;
    }
    let d = `M ${s.points[0].x} ${s.points[0].y}`;
    for (let i = 1; i < s.points.length - 1; i++) {
      const mx = (s.points[i].x + s.points[i + 1].x) * 0.5;
      const my = (s.points[i].y + s.points[i + 1].y) * 0.5;
      d += ` Q ${s.points[i].x} ${s.points[i].y} ${mx} ${my}`;
    }
    const last = s.points[s.points.length - 1];
    d += ` L ${last.x} ${last.y}`;
    parts.push(
      `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.size}" stroke-linecap="${cap}" stroke-linejoin="round"${opacity}/>`
    );
  }

  for (const tb of page.textBoxes) {
    const escaped = tb.text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    parts.push(
      `<text x="${tb.x}" y="${tb.y + tb.fontSize}" font-size="${tb.fontSize}" font-weight="${tb.bold ? "700" : "400"}" fill="${tb.color}">${escaped}</text>`
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/**
 * Import pages of a PDF file using Obsidian's built-in PDF.js loader
 * (zero extra bundle size on Android & Desktop!).
 */
export async function importPdfPages(
  pdfBytes: ArrayBuffer,
  targetWidth: number,
  maxPages = 40
): Promise<Array<{ width: number; height: number; dataUrl: string }>> {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes) });
  const pdf = await task.promise;
  const count = Math.min(pdf.numPages, maxPages);
  const results: Array<{ width: number; height: number; dataUrl: string }> = [];

  for (let i = 1; i <= count; i++) {
    const page = await pdf.getPage(i);
    const baseVp = page.getViewport({ scale: 1 });
    const logicalScale = targetWidth / baseVp.width;
    const renderScale = logicalScale * 2; // crisp 2x retina raster
    const vp = page.getViewport({ scale: renderScale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    results.push({
      width: Math.round(targetWidth),
      height: Math.round(baseVp.height * logicalScale),
      dataUrl: canvas.toDataURL("image/jpeg", 0.86),
    });
  }

  return results;
}
