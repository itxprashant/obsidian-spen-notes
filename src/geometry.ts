import type {
  BBox,
  DetectedShape,
  ImageItem,
  Point2D,
  Stroke,
  StrokePoint,
  TextBox,
} from "./types";

export function uid(prefix = "id"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function bboxExpand(b: BBox, pad: number): BBox {
  return {
    minX: b.minX - pad,
    minY: b.minY - pad,
    maxX: b.maxX + pad,
    maxY: b.maxY + pad,
  };
}

export function bboxIntersects(a: BBox, b: BBox): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function bboxContainsPoint(b: BBox, p: Point2D, pad = 0): boolean {
  return (
    p.x >= b.minX - pad &&
    p.x <= b.maxX + pad &&
    p.y >= b.minY - pad &&
    p.y <= b.maxY + pad
  );
}

export function mergeBBoxes(boxes: BBox[]): BBox | null {
  if (boxes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY };
}

export function computeStrokeBBox(stroke: Stroke): BBox {
  const pad = Math.max(2, stroke.size * 0.9);
  if (stroke.shape) {
    const pts = stroke.shape.points;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const bb = { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
    stroke._bbox = bb;
    return bb;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of stroke.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) {
    const bb = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    stroke._bbox = bb;
    return bb;
  }
  const bb = { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  stroke._bbox = bb;
  return bb;
}

export function getStrokeBBox(stroke: Stroke): BBox {
  return stroke._bbox ?? computeStrokeBBox(stroke);
}

export function getTextBoxBBox(tb: TextBox): BBox {
  const lines = tb.text.split("\n").length;
  const estHeight = tb.height ?? Math.max(tb.fontSize * 1.6, lines * tb.fontSize * 1.45 + (tb.bgColor ? 20 : 8));
  return {
    minX: tb.x,
    minY: tb.y,
    maxX: tb.x + tb.width,
    maxY: tb.y + estHeight,
  };
}

export function getImageBBox(img: ImageItem): BBox {
  return {
    minX: img.x,
    minY: img.y,
    maxX: img.x + img.width,
    maxY: img.y + img.height,
  };
}

/**
 * Hit test a point against a stroke (used by stroke eraser & lasso).
 */
export function hitTestStroke(stroke: Stroke, p: Point2D, radius: number): boolean {
  const bb = getStrokeBBox(stroke);
  if (!bboxContainsPoint(bb, p, radius)) return false;

  const threshold = radius + stroke.size * 0.45;

  if (stroke.shape) {
    const pts = getShapeOutlinePoints(stroke.shape, 36);
    if (pts.length === 1) return dist(p, pts[0]) <= threshold;
    for (let i = 0; i < pts.length - 1; i++) {
      if (pointToSegmentDist(p, pts[i], pts[i + 1]) <= threshold) return true;
    }
    return false;
  }

  const pts = stroke.points;
  if (pts.length === 0) return false;
  if (pts.length === 1) return dist(p, pts[0]) <= threshold;

  for (let i = 0; i < pts.length - 1; i++) {
    if (pointToSegmentDist(p, pts[i], pts[i + 1]) <= threshold) return true;
  }
  return false;
}

/**
 * Segment-vs-segment check for fast swipe erasing between two pointer samples.
 */
export function segmentHitTestStroke(
  stroke: Stroke,
  a: Point2D,
  b: Point2D,
  radius: number
): boolean {
  const segBox: BBox = {
    minX: Math.min(a.x, b.x) - radius,
    minY: Math.min(a.y, b.y) - radius,
    maxX: Math.max(a.x, b.x) + radius,
    maxY: Math.max(a.y, b.y) + radius,
  };
  if (!bboxIntersects(getStrokeBBox(stroke), segBox)) return false;

  const len = dist(a, b);
  const steps = Math.max(1, Math.ceil(len / Math.max(4, radius * 0.6)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (hitTestStroke(stroke, p, radius)) return true;
  }
  return false;
}

/**
 * Real geometric area eraser: splits a stroke polyline around a circle (center, radius),
 * returning 0, 1, or multiple new Stroke objects (preserving pressure/tilt/shape style).
 */
export function splitStrokeByCircle(
  stroke: Stroke,
  center: Point2D,
  radius: number
): Stroke[] | null {
  const bb = getStrokeBBox(stroke);
  const eraseBox: BBox = {
    minX: center.x - radius,
    minY: center.y - radius,
    maxX: center.x + radius,
    maxY: center.y + radius,
  };
  if (!bboxIntersects(bb, eraseBox)) return null;

  // Convert snapped shapes into dense polyline first if erased by area eraser
  let sourcePts: StrokePoint[];
  if (stroke.shape) {
    const outline = getShapeOutlinePoints(stroke.shape, 48);
    sourcePts = outline.map((pt) => ({ x: pt.x, y: pt.y, p: 0.5 }));
  } else {
    sourcePts = stroke.points;
  }

  if (sourcePts.length === 0) return null;

  const r = Math.max(1, radius);
  const rSq = r * r;

  const isInside = (pt: Point2D) => {
    const dx = pt.x - center.x;
    const dy = pt.y - center.y;
    return dx * dx + dy * dy <= rSq;
  };

  // Resample any long segments near the eraser circle so cuts are crisp and exact
  const dense: StrokePoint[] = [];
  for (let i = 0; i < sourcePts.length; i++) {
    const cur = sourcePts[i];
    if (i > 0) {
      const prev = sourcePts[i - 1];
      const d = dist(prev, cur);
      const minD = pointToSegmentDist(center, prev, cur);
      if (minD <= r + 2 && d > 3) {
        const sub = Math.min(40, Math.ceil(d / 2.5));
        for (let s = 1; s < sub; s++) {
          const t = s / sub;
          dense.push({
            x: prev.x + (cur.x - prev.x) * t,
            y: prev.y + (cur.y - prev.y) * t,
            p: prev.p + (cur.p - prev.p) * t,
            tx: prev.tx !== undefined && cur.tx !== undefined ? prev.tx + (cur.tx - prev.tx) * t : prev.tx,
            ty: prev.ty !== undefined && cur.ty !== undefined ? prev.ty + (cur.ty - prev.ty) * t : prev.ty,
          });
        }
      }
    }
    dense.push(cur);
  }

  let erasedAny = false;
  const segments: StrokePoint[][] = [];
  let current: StrokePoint[] = [];

  for (const pt of dense) {
    if (isInside(pt)) {
      erasedAny = true;
      if (current.length >= 2) {
        segments.push(current);
      }
      current = [];
    } else {
      current.push(pt);
    }
  }
  if (current.length >= 2) {
    segments.push(current);
  }

  if (!erasedAny) return null;

  return segments.map((pts, idx) => {
    const copy: Stroke = {
      id: idx === 0 ? stroke.id : uid("s"),
      tool: stroke.tool,
      penType: stroke.penType,
      color: stroke.color,
      size: stroke.size,
      opacity: stroke.opacity,
      points: pts,
      straight: stroke.straight,
    };
    computeStrokeBBox(copy);
    return copy;
  });
}

/**
 * Ray-casting point-in-polygon for freeform lasso selection.
 */
export function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function strokeInPolygon(stroke: Stroke, poly: Point2D[]): boolean {
  const pts = stroke.shape ? getShapeOutlinePoints(stroke.shape, 20) : stroke.points;
  if (pts.length === 0) return false;
  // Require at least 35% of sampled points inside lasso (feels natural like Samsung Notes)
  const step = Math.max(1, Math.floor(pts.length / 24));
  let total = 0;
  let inside = 0;
  for (let i = 0; i < pts.length; i += step) {
    total++;
    if (pointInPolygon(pts[i], poly)) inside++;
  }
  return total > 0 && inside / total >= 0.35;
}

export function strokeInRect(stroke: Stroke, rect: BBox): boolean {
  return bboxIntersects(getStrokeBBox(stroke), rect);
}

/**
 * Smooth points with exponential moving average for jitter-free handwriting
 * while keeping endpoints pinned exactly to the S Pen tip.
 */
export function smoothStrokePoints(pts: StrokePoint[], window = 2): StrokePoint[] {
  if (pts.length <= 2) return pts;
  const out: StrokePoint[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const start = Math.max(0, i - window);
    const end = Math.min(pts.length - 1, i + window);
    let sx = 0;
    let sy = 0;
    let sp = 0;
    let wSum = 0;
    for (let j = start; j <= end; j++) {
      const w = 1 - Math.abs(j - i) / (window + 1);
      sx += pts[j].x * w;
      sy += pts[j].y * w;
      sp += pts[j].p * w;
      wSum += w;
    }
    out.push({
      x: sx / wSum,
      y: sy / wSum,
      p: sp / wSum,
      tx: pts[i].tx,
      ty: pts[i].ty,
      t: pts[i].t,
    });
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Decimate ultra-dense identical points to keep .spen files compact & fast.
 */
export function simplifyPoints(pts: StrokePoint[], minDist = 0.6): StrokePoint[] {
  if (pts.length <= 2) return pts;
  const out: StrokePoint[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = out[out.length - 1];
    if (dist(prev, pts[i]) >= minDist) {
      out.push(pts[i]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Convert a DetectedShape to sample polyline points for hit-testing / erasing / lasso.
 */
export function getShapeOutlinePoints(shape: DetectedShape, segments = 36): Point2D[] {
  const pts = shape.points;
  switch (shape.kind) {
    case "line":
    case "arrow":
      return pts.length >= 2 ? [pts[0], pts[1]] : pts;
    case "rect":
    case "roundRect": {
      if (pts.length < 2) return pts;
      const [a, b] = pts;
      const p0 = { x: a.x, y: a.y };
      const p1 = { x: b.x, y: a.y };
      const p2 = { x: b.x, y: b.y };
      const p3 = { x: a.x, y: b.y };
      return [p0, p1, p2, p3, p0];
    }
    case "triangle": {
      if (pts.length < 3) return pts;
      return [pts[0], pts[1], pts[2], pts[0]];
    }
    case "ellipse": {
      if (pts.length < 2) return pts;
      const [a, b] = pts;
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const rx = Math.abs(b.x - a.x) / 2;
      const ry = Math.abs(b.y - a.y) / 2;
      const res: Point2D[] = [];
      for (let i = 0; i <= segments; i++) {
        const ang = (i / segments) * Math.PI * 2;
        res.push({ x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry });
      }
      return res;
    }
  }
}

/**
 * Snap a line endpoint to 0°, 45°, 90° when within tolerance (deg).
 */
export function snapLineAngle(start: Point2D, end: Point2D, tolDeg = 6): Point2D {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 6) return end;
  const ang = Math.atan2(dy, dx);
  const deg = (ang * 180) / Math.PI;
  const step = 45;
  const nearest = Math.round(deg / step) * step;
  if (Math.abs(deg - nearest) <= tolDeg) {
    const rad = (nearest * Math.PI) / 180;
    return { x: start.x + Math.cos(rad) * len, y: start.y + Math.sin(rad) * len };
  }
  return end;
}

/**
 * Project point p onto an infinite ruler line through (cx, cy) at angle `angle`.
 */
export function projectPointToRuler(
  p: Point2D,
  cx: number,
  cy: number,
  angle: number,
  halfOffset = 0
): Point2D {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Ruler edge offset along perpendicular normal
  const nx = -sin;
  const ny = cos;
  const ox = cx + nx * halfOffset;
  const oy = cy + ny * halfOffset;
  const t = (p.x - ox) * cos + (p.y - oy) * sin;
  return { x: ox + t * cos, y: oy + t * sin };
}

/**
 * Perpendicular distance from point p to the ruler line segment.
 */
export function distanceToRulerEdge(
  p: Point2D,
  cx: number,
  cy: number,
  angle: number,
  halfLen: number,
  edgeOffset: number
): { dist: number; projected: Point2D } {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const nx = -sin;
  const ny = cos;
  const ox = cx + nx * edgeOffset;
  const oy = cy + ny * edgeOffset;
  const t = (p.x - ox) * cos + (p.y - oy) * sin;
  const clamped = Math.max(-halfLen, Math.min(halfLen, t));
  const proj = { x: ox + clamped * cos, y: oy + clamped * sin };
  return { dist: Math.hypot(p.x - proj.x, p.y - proj.y), projected: proj };
}

/**
 * Samsung Notes-style "Hold to Snap" geometric shape recognizer.
 * Detects straight lines, circles/ellipses, rectangles/squares, and triangles.
 */
export function detectShape(rawPts: StrokePoint[]): DetectedShape | null {
  if (rawPts.length < 6) return null;

  const start = rawPts[0];
  const end = rawPts[rawPts.length - 1];

  let pathLen = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) pathLen += dist(rawPts[i - 1], p);
  }

  const width = maxX - minX;
  const height = maxY - minY;
  const diag = Math.hypot(width, height);
  if (diag < 18 || pathLen < 20) return null;

  const directDist = dist(start, end);

  // 1) Straight line check
  const straightness = directDist / pathLen;
  if (straightness > 0.9) {
    const snappedEnd = snapLineAngle(start, end, 7);
    return {
      kind: "line",
      points: [
        { x: start.x, y: start.y },
        { x: snappedEnd.x, y: snappedEnd.y },
      ],
    };
  }

  // Max deviation from straight line start->end
  let maxLineDev = 0;
  for (const p of rawPts) {
    const d = pointToSegmentDist(p, start, end);
    if (d > maxLineDev) maxLineDev = d;
  }
  if (maxLineDev < Math.max(8, directDist * 0.055) && directDist > 24) {
    const snappedEnd = snapLineAngle(start, end, 7);
    return {
      kind: "line",
      points: [
        { x: start.x, y: start.y },
        { x: snappedEnd.x, y: snappedEnd.y },
      ],
    };
  }

  // 2) Closed shape checks (circle/ellipse, rectangle, triangle)
  const isClosed = directDist < Math.max(42, diag * 0.34);
  if (!isClosed) {
    // Check for arrow? (skip noisy false positives unless obvious)
    return null;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = width / 2;
  const ry = height / 2;

  if (rx > 8 && ry > 8) {
    // Ellipse fit score: normalized radial error ((x-cx)/rx)^2 + ((y-cy)/ry)^2 ≈ 1
    let radialErr = 0;
    for (const p of rawPts) {
      const nx = (p.x - cx) / rx;
      const ny = (p.y - cy) / ry;
      const r = Math.hypot(nx, ny);
      radialErr += Math.abs(r - 1);
    }
    radialErr /= rawPts.length;

    // Rectangle fit score: distance to closest bounding box edge
    let rectErr = 0;
    for (const p of rawPts) {
      const dEdge = Math.min(
        Math.abs(p.x - minX),
        Math.abs(p.x - maxX),
        Math.abs(p.y - minY),
        Math.abs(p.y - maxY)
      );
      rectErr += dEdge / Math.max(rx, ry);
    }
    rectErr /= rawPts.length;

    // Check triangle corners with RDP simplification
    const rdp = rdpSimplify(rawPts, Math.max(10, diag * 0.085));
    // Closed polygon vertices (drop closing point if near start)
    const verts =
      rdp.length > 1 && dist(rdp[0], rdp[rdp.length - 1]) < Math.max(30, diag * 0.25)
        ? rdp.slice(0, -1)
        : rdp;

    if (verts.length === 3 && rectErr > 0.14) {
      return {
        kind: "triangle",
        points: verts.map((v) => ({ x: v.x, y: v.y })),
      };
    }

    if (rectErr < 0.14 && rectErr <= radialErr * 1.1) {
      // Snap near-squares to exact squares
      let x0 = minX;
      let y0 = minY;
      let x1 = maxX;
      let y1 = maxY;
      const ratio = width / height;
      if (ratio > 0.85 && ratio < 1.18) {
        const side = (width + height) / 2;
        x0 = cx - side / 2;
        x1 = cx + side / 2;
        y0 = cy - side / 2;
        y1 = cy + side / 2;
      }
      return {
        kind: "rect",
        points: [
          { x: x0, y: y0 },
          { x: x1, y: y1 },
        ],
      };
    }

    if (radialErr < 0.2) {
      let ex = rx;
      let ey = ry;
      const ratio = rx / ry;
      // Snap near-circles to true circles
      if (ratio > 0.82 && ratio < 1.22) {
        const r = (rx + ry) / 2;
        ex = r;
        ey = r;
      }
      return {
        kind: "ellipse",
        points: [
          { x: cx - ex, y: cy - ey },
          { x: cx + ex, y: cy + ey },
        ],
      };
    }
  }

  return null;
}

function rdpSimplify(points: Point2D[], epsilon: number): Point2D[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i++) {
    const d = pointToSegmentDist(points[i], points[0], points[end]);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, index + 1), epsilon);
    const right = rdpSimplify(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [points[0], points[end]];
}

/**
 * Transform a point by translate + scale + rotate around center (cx, cy).
 */
export function transformPoint(
  p: Point2D,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  sx: number,
  sy: number,
  angleRad: number
): Point2D {
  const rx = (p.x - cx) * sx;
  const ry = (p.y - cy) * sy;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return {
    x: cx + rx * cos - ry * sin + dx,
    y: cy + rx * sin + ry * cos + dy,
  };
}

export function transformStroke(
  stroke: Stroke,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  sx: number,
  sy: number,
  angleRad: number
): void {
  if (stroke.shape) {
    // Preserve shape when only translating/uniform scaling without rotation
    if (Math.abs(angleRad) < 1e-4) {
      stroke.shape.points = stroke.shape.points.map((pt) =>
        transformPoint(pt, cx, cy, dx, dy, sx, sy, 0)
      );
      if (Math.abs(sx) > 0 && Math.abs(sy) > 0 && sx === sy) {
        stroke.size = Math.max(1, stroke.size * Math.abs(sx));
      }
    } else if (stroke.shape.kind === "line" || stroke.shape.kind === "arrow" || stroke.shape.kind === "triangle") {
      stroke.shape.points = stroke.shape.points.map((pt) =>
        transformPoint(pt, cx, cy, dx, dy, sx, sy, angleRad)
      );
    } else {
      // Convert rect/ellipse to rotated polyline on arbitrary rotation
      const outline = getShapeOutlinePoints(stroke.shape, 48).map((pt) => {
        const tp = transformPoint(pt, cx, cy, dx, dy, sx, sy, angleRad);
        return { x: tp.x, y: tp.y, p: 0.5 };
      });
      stroke.shape = undefined;
      stroke.points = outline;
    }
  } else {
    stroke.points = stroke.points.map((pt) => {
      const tp = transformPoint(pt, cx, cy, dx, dy, sx, sy, angleRad);
      return { ...pt, x: tp.x, y: tp.y };
    });
  }
  const avgScale = (Math.abs(sx) + Math.abs(sy)) / 2;
  if (Math.abs(avgScale - 1) > 1e-3) {
    stroke.size = Math.max(0.8, Math.min(80, stroke.size * avgScale));
  }
  computeStrokeBBox(stroke);
}
