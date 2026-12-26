import type { SpenDocument } from "./types";

export interface HistoryCommand {
  undo(doc: SpenDocument): void;
  redo(doc: SpenDocument): void;
  label?: string;
}

/**
 * Lightweight command-based Undo/Redo stack.
 * Supports 120+ steps with near-zero memory overhead.
 */
export class HistoryManager {
  private undoStack: HistoryCommand[] = [];
  private redoStack: HistoryCommand[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 150) {
    this.maxDepth = maxDepth;
  }

  push(cmd: HistoryCommand): void {
    this.undoStack.push(cmd);
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  undo(doc: SpenDocument): HistoryCommand | null {
    const cmd = this.undoStack.pop();
    if (!cmd) return null;
    cmd.undo(doc);
    this.redoStack.push(cmd);
    return cmd;
  }

  redo(doc: SpenDocument): HistoryCommand | null {
    const cmd = this.redoStack.pop();
    if (!cmd) return null;
    cmd.redo(doc);
    this.undoStack.push(cmd);
    return cmd;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}

export function cloneValue<T>(val: T): T {
  if (typeof structuredClone === "function") {
    return structuredClone(val);
  }
  return JSON.parse(JSON.stringify(val)) as T;
}

/**
 * Snapshot a single page for rare structural ops (clear page, reorder, page delete).
 */
export function makePageSnapshotCommand<T>(
  label: string,
  getSnapshot: () => T,
  applySnapshot: (snap: T) => void,
  beforeSnap?: T
): HistoryCommand {
  const before = beforeSnap !== undefined ? cloneValue(beforeSnap) : cloneValue(getSnapshot());
  const after = cloneValue(getSnapshot());
  return {
    label,
    undo: () => applySnapshot(cloneValue(before)),
    redo: () => applySnapshot(cloneValue(after)),
  };
}
