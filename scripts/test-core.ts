import assert from "node:assert/strict";
import { adaptInkColor, DEFAULT_SETTINGS, isDarkColor } from "../src/constants.ts";
import {
  computeStrokeBBox,
  detectShape,
  hitTestStroke,
  pointInPolygon,
  splitStrokeByCircle,
  transformStroke,
} from "../src/geometry.ts";
import { HistoryManager } from "../src/history.ts";
import { createNewDocument, deserializeDocument, serializeDocument } from "../src/storage.ts";
import type { Stroke } from "../src/types.ts";

// 1) Color adaptation
assert.equal(isDarkColor("#111827"), true);
assert.equal(isDarkColor("#FFFFFF"), false);
const lightAdapted = adaptInkColor("#111827", true);
assert.equal(isDarkColor(lightAdapted), false, "dark ink should adapt to light on dark paper");

// 2) Straight line shape snap
const linePts = Array.from({ length: 12 }, (_, i) => ({
  x: 10 + i * 10,
  y: 50 + Math.sin(i * 0.4) * 1.2,
  p: 0.5,
}));
const lineShape = detectShape(linePts);
assert.ok(lineShape && lineShape.kind === "line", "should detect straight line");

// 3) Circle shape snap
const circlePts = Array.from({ length: 40 }, (_, i) => {
  const a = (i / 39) * Math.PI * 2;
  return { x: 200 + Math.cos(a) * 60, y: 200 + Math.sin(a) * 58, p: 0.5 };
});
const circleShape = detectShape(circlePts);
assert.ok(circleShape && circleShape.kind === "ellipse", "should detect circle/ellipse");

// 4) Rectangle shape snap
const rectPts = [
  ...Array.from({ length: 8 }, (_, i) => ({ x: 100 + i * 15, y: 100, p: 0.5 })),
  ...Array.from({ length: 6 }, (_, i) => ({ x: 205, y: 100 + i * 15, p: 0.5 })),
  ...Array.from({ length: 8 }, (_, i) => ({ x: 205 - i * 15, y: 175, p: 0.5 })),
  ...Array.from({ length: 6 }, (_, i) => ({ x: 100, y: 175 - i * 15, p: 0.5 })),
];
const rectShape = detectShape(rectPts);
assert.ok(rectShape && rectShape.kind === "rect", "should detect rectangle");

// 5) Geometric area eraser splitting a stroke cleanly in two
const stroke: Stroke = {
  id: "s1",
  tool: "pen",
  penType: "fountain",
  color: "#111827",
  size: 3,
  opacity: 1,
  points: Array.from({ length: 21 }, (_, i) => ({ x: i * 10, y: 50, p: 0.6 })),
};
computeStrokeBBox(stroke);
assert.equal(hitTestStroke(stroke, { x: 100, y: 52 }, 8), true);
assert.equal(hitTestStroke(stroke, { x: 100, y: 120 }, 8), false);

const split = splitStrokeByCircle(stroke, { x: 100, y: 50 }, 18);
assert.ok(split && split.length === 2, `expected 2 split segments, got ${split?.length}`);
assert.ok(split[0].points.every((p) => p.x < 82.5));
assert.ok(split[1].points.every((p) => p.x > 117.5));

// 6) Lasso point-in-polygon
const poly = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];
assert.equal(pointInPolygon({ x: 50, y: 50 }, poly), true);
assert.equal(pointInPolygon({ x: 150, y: 50 }, poly), false);

// 7) Transform stroke translate + scale
const moved = structuredClone(stroke);
transformStroke(moved, 100, 50, 25, -10, 1, 1, 0);
assert.equal(Math.round(moved.points[0].x), 25);
assert.equal(Math.round(moved.points[0].y), 40);

// 8) Storage serialization round-trip (strips runtime _bbox)
const doc = createNewDocument("Test Lecture", DEFAULT_SETTINGS);
doc.pages[0].strokes.push(stroke);
const json = serializeDocument(doc);
assert.equal(json.includes("_bbox"), false, "serialized .spen must strip runtime _bbox cache");
const parsed = deserializeDocument(json, "Fallback");
assert.equal(parsed.title, "Test Lecture");
assert.equal(parsed.pages[0].strokes.length, 1);
assert.ok(parsed.pages[0].strokes[0]._bbox, "deserialized stroke should rebuild _bbox");

// 9) History undo/redo
const hist = new HistoryManager();
const hDoc = createNewDocument("Hist", DEFAULT_SETTINGS);
hist.push({
  undo: (d) => d.pages[0].strokes.pop(),
  redo: (d) => d.pages[0].strokes.push(stroke),
});
hDoc.pages[0].strokes.push(stroke);
assert.equal(hist.canUndo(), true);
hist.undo(hDoc);
assert.equal(hDoc.pages[0].strokes.length, 0);
assert.equal(hist.canRedo(), true);
hist.redo(hDoc);
assert.equal(hDoc.pages[0].strokes.length, 1);

console.log("ALL 9 CORE TESTS PASSED");
