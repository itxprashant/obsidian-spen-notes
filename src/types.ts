export type PenType =
  | "fountain"
  | "calligraphy"
  | "ballpoint"
  | "pencil"
  | "brush";

export type ToolType =
  | "pen"
  | "highlighter"
  | "eraser"
  | "lasso"
  | "text"
  | "pan";

export type EraserMode = "stroke" | "area";

export type LassoMode = "freeform" | "rect";

export type ScrollMode = "pages" | "infinite";

export type PageTemplate =
  | "blank"
  | "ruled-narrow"
  | "ruled-medium"
  | "ruled-wide"
  | "ruled-margin"
  | "grid-small"
  | "grid-medium"
  | "grid-engineering"
  | "dotted"
  | "cornell"
  | "checklist";

export type ToolbarDock = "top" | "bottom" | "left" | "right" | "floating";

export type ShapeKind =
  | "line"
  | "rect"
  | "roundRect"
  | "ellipse"
  | "triangle"
  | "arrow";

export interface StrokePoint {
  x: number;
  y: number;
  p: number; // pressure 0..1
  tx?: number; // tiltX degrees -90..90
  ty?: number; // tiltY degrees -90..90
  t?: number; // timestamp ms delta or epoch
}

export interface DetectedShape {
  kind: ShapeKind;
  /** Key points in page coordinates depending on kind:
   * - line / arrow: [start, end]
   * - rect / roundRect / ellipse: [topLeft, bottomRight] (plus optional rotation)
   * - triangle: [p0, p1, p2]
   */
  points: Array<{ x: number; y: number }>;
  rotation?: number;
}

export interface Stroke {
  id: string;
  tool: "pen" | "highlighter";
  penType: PenType;
  color: string;
  size: number;
  opacity: number;
  points: StrokePoint[];
  /** Present when stroke was snapped to a clean geometric shape */
  shape?: DetectedShape;
  /** Cached world bbox for fast hit-testing & culling (not serialized) */
  _bbox?: BBox;
  /** Highlighter straight-line flag */
  straight?: boolean;
}

export interface TextBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  text: string;
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
  /** Optional sticky note background fill */
  bgColor?: string;
  rotation?: number;
}

export interface ImageItem {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Data URL (image/png, image/jpeg, image/webp) or vault-relative path */
  src: string;
  opacity: number;
  rotation?: number;
  /** Render behind ink (great for PDF backgrounds & diagrams) */
  behindInk?: boolean;
  /** Lock from accidental lasso/drag selection (e.g. PDF background) */
  locked?: boolean;
}

export interface Page {
  id: string;
  width: number;
  height: number;
  template?: PageTemplate;
  bgColor?: string;
  strokes: Stroke[];
  textBoxes: TextBox[];
  images: ImageItem[];
  /** Optional PDF source reference */
  pdfBackground?: ImageItem;
}

export interface SpenDocument {
  version: 1;
  title: string;
  createdAt: number;
  updatedAt: number;
  scrollMode: ScrollMode;
  pageWidth: number;
  pageHeight: number;
  defaultTemplate: PageTemplate;
  defaultBgColor: string;
  pages: Page[];
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PenPreset {
  id: string;
  tool: "pen" | "highlighter";
  penType: PenType;
  color: string;
  size: number;
  opacity: number;
}

export interface RulerState {
  visible: boolean;
  /** Center position in viewport-space of page container (unscaled page 0? No, screen CSS px inside viewport!) */
  x: number;
  y: number;
  /** Angle in radians */
  angle: number;
  length: number;
}

export interface SelectionState {
  pageIndex: number;
  strokeIds: string[];
  textBoxIds: string[];
  imageIds: string[];
  bbox: BBox;
  /** Rotation in radians when transforming */
  rotation: number;
}

export interface ToolState {
  activeTool: ToolType;
  penType: PenType;
  penColor: string;
  penSize: number;
  penOpacity: number;
  highlighterColor: string;
  highlighterSize: number;
  highlighterOpacity: number;
  highlighterStraight: boolean;
  eraserMode: EraserMode;
  eraserSize: number;
  eraserHighlighterOnly: boolean;
  lassoMode: LassoMode;
  textSize: number;
  textColor: string;
  textBold: boolean;
  textItalic: boolean;
  quickColors: string[];
  favorites: PenPreset[];
  snapToShape: boolean;
  fingerDrawing: boolean;
  readOnly: boolean;
  canvasLocked: boolean;
  darkModeAdapt: boolean;
  toolbarDock: ToolbarDock;
  toolbarCollapsed: boolean;
  floatingPos: { x: number; y: number } | null;
}

export interface SpenSettings {
  defaultFolder: string;
  defaultTemplate: PageTemplate;
  defaultBgColor: string;
  defaultScrollMode: ScrollMode;
  defaultPagePreset: "a4" | "letter" | "tablet";
  defaultPenType: PenType;
  defaultPenColor: string;
  defaultPenSize: number;
  fingerDrawingDefault: boolean;
  spenButtonAction: "eraser" | "lasso" | "none";
  snapToShape: boolean;
  darkModeAdapt: boolean;
  autoSaveMs: number;
  showHoverCursor: boolean;
  twoFingerUndo: boolean;
  threeFingerRedo: boolean;
  favorites: PenPreset[];
  quickColors: string[];
  toolbarDock: ToolbarDock;
  floatingPos: { x: number; y: number } | null;
}

export interface Point2D {
  x: number;
  y: number;
}
