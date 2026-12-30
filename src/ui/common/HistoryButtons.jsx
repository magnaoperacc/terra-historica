import { useStore, undo, redo, canUndo, canRedo } from '../../store.js';







// --- history buttons -----------------------------------------------------------

export function HistoryButtons() {
  useStore((s) => s); // re-render on any change so disabled states update
  return (
    <div className="btn-group">
      <button className="btn" onClick={undo} disabled={!canUndo()} title="Undo (⌘Z)">↩</button>
      <button className="btn" onClick={redo} disabled={!canRedo()} title="Redo (⇧⌘Z)">↪</button>
    </div>
  );
}
