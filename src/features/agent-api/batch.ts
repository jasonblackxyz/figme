import { useDocumentStore } from '@stores/documentStore.ts';
import type { FIGMIIDocument } from '@primitives/document-model/types.ts';

let depth = 0;
let prevDoc: FIGMIIDocument | null = null;
let pendingDoc: FIGMIIDocument | null = null;

/**
 * Returns true if currently inside a batch() call.
 * Used by convenience methods in agentApi to skip redundant pushUndo() calls
 * and by the console logger as a defense-in-depth guard.
 */
export function isBatching(): boolean {
  return depth > 0;
}

/**
 * Returns the pending document state during a batch, or null outside a batch.
 * Read helpers in agentApi should prefer this over store.getState() so that
 * mutations within a batch are visible to subsequent reads.
 */
export function getPendingDocument(): FIGMIIDocument | null {
  return pendingDoc;
}

/**
 * Update the pending document state during a batch.
 * Throws if called outside a batch — callers should use store.setDocument() instead.
 */
export function setPendingDocument(doc: FIGMIIDocument): void {
  if (depth === 0) {
    throw new Error('setPendingDocument called outside batch — use store.setDocument() instead');
  }
  pendingDoc = doc;
}

/**
 * Execute multiple mutations with a single undo entry and a single store notification.
 *
 * All synchronous mutations inside fn are accumulated in memory. The Zustand store
 * is updated exactly once when the outermost batch completes, which means:
 *   - React re-renders happen once (not N times)
 *   - Console logger fires once (not N times)
 *   - Subscribers see one state transition
 *
 * On error, pending changes are discarded (transactional rollback) without corrupting
 * the undo/redo stacks, and the error is re-thrown. The document remains unchanged.
 *
 * Usage from console: FIGMII.batch(() => { FIGMII.addLayer(...); FIGMII.addLayer(...); })
 */
export function batch(fn: () => void): void {
  if (depth === 0) {
    const current = useDocumentStore.getState().document;
    prevDoc = current;
    pendingDoc = current;
  }
  depth++;
  try {
    fn();
  } catch (err) {
    depth--;
    if (depth === 0) {
      prevDoc = null;
      pendingDoc = null; // discard on error without modifying undo/redo stacks
    }
    throw err;
  }
  depth--;
  if (depth === 0) {
    const original = prevDoc;
    const next = pendingDoc;
    prevDoc = null;
    pendingDoc = null;
    if (next && original && next !== original) {
      const store = useDocumentStore.getState();
      useDocumentStore.setState({
        undoStack: [...store.undoStack.slice(-49), original],
        redoStack: [],
      });
      useDocumentStore.getState().setDocument(next); // single document-change notification
    }
  }
}
