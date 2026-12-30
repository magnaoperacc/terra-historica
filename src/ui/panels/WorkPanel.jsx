import { useCallback, useEffect, useRef, useState } from 'react';









import { useDismiss } from '../dismiss.js';
import { DISMISS_LEVEL } from '../dismiss.js';
import { useDialogFocus } from '../dismiss.js';


// --- workspace panel host -------------------------------------------------------

/**
 * One contextual panel at a time. Dismissal is `useDismiss`, the same rules
 * every other panel in the workspace follows; the only thing special here is
 * that unloaded text in the import box asks before it is thrown away.
 */
export function WorkPanel({ title, subtitle, onClose, children, className = '', hasDraft = false, footer, discardRequested = false, onKeepEditing }) {
  const ref = useRef(null);
  const opener = useRef(null);
  const [discarding, setDiscarding] = useState(false);

  useEffect(() => {
    opener.current = document.activeElement;
    return () => {
      const node = opener.current;
      // Only pull focus back if the user has not already moved on to something
      // else deliberately. "Open panel" exists only while the panel is closed,
      // so it is looked up here rather than remembered.
      if (document.activeElement !== document.body) return;
      const target = node?.isConnected && node !== document.body ? node : document.querySelector('.task-toggle');
      target?.focus?.();
    };
  }, []);

  const titleId = useDialogFocus(ref);
  const guard = useCallback(
    () => { if (!hasDraft) return true; setDiscarding(true); return false; },
    [hasDraft]
  );
  useDismiss(ref, onClose, { level: DISMISS_LEVEL.panel, guard, ignore: () => className.includes('destination-panel') });

  return (
    <aside className={`work-panel ${className}`} ref={ref} role="dialog" aria-labelledby={titleId}>
      <div className="panel-head">
        <div>
          <h2 id={titleId} tabIndex={-1}>{title}</h2>
          {subtitle && <div className="dim small">{subtitle}</div>}
        </div>
        <button className="icon-btn" onClick={() => { if (guard()) onClose(); }} title="Close" aria-label={`Close ${title}`}>✕</button>
      </div>
      {(discarding || discardRequested) && <div className="panel-section" role="alert">
        <p>Discard the text you have not loaded yet?</p>
        <button className="btn" onClick={onClose}>Discard</button>
        <button className="btn" onClick={() => { setDiscarding(false); onKeepEditing?.(); }}>Keep editing</button>
      </div>}
      <div className="panel-body">{children}</div>
      {footer}
    </aside>
  );
}
