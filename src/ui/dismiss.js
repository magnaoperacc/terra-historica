import { useEffect, useId, useRef } from 'react';











// --- shared panel dismissal ----------------------------------------------------

// Every open panel registers here so Escape can be answered by one of them
// rather than by all of them at once.
export const openPanels = [];

/**
 * Outside-click and Escape dismissal, shared by every panel in the workspace.
 *
 * Two details do most of the work:
 *
 * A click is a press *and a release in the same place*, not a press. Dismissing
 * on `pointerdown` alone also dismisses on the first pixel of a globe orbit or
 * a map pan, so a panel could not survive the gesture it was opened to watch.
 * Tracking the pair costs one more listener and lets the map be dragged behind
 * an open panel.
 *
 * Focus is never consulted. Colour pickers and file choosers
 * steal focus and fire blur/focusout with no document-level
 * pointer event at all, so closing on focus loss would make half the controls
 * inside these panels impossible to use.
 *
 * `level` decides who answers Escape when several panels are open: the region
 * panel is a transient response to a click and outranks a panel the user parked
 * open, and the timeline dock — the one panel meant to stay — ranks lowest.
 */
export function useDismiss(ref, onDismiss, { enabled = true, level = 0, guard, ignore } = {}) {
  const latest = useRef(null);
  latest.current = { onDismiss, guard, ignore };

  useEffect(() => {
    if (!enabled) return undefined;
    const entry = { level, at: openPanels.length ? openPanels[openPanels.length - 1].at + 1 : 0 };
    openPanels.push(entry);

    const allowed = () => latest.current.guard?.() !== false;
    const outside = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      if (ref.current?.contains(target)) return false;
      // The section toggles own their own open/closed state; letting the
      // outside handler fire too would close and immediately reopen a panel.
      // `data-panel-keep` marks the floating map controls, which are chrome in
      // the same sense: using one must not dismiss a panel the user left open.
      if (target.closest('[data-panel-nav], [data-panel-keep]')) return false;
      return !latest.current.ignore?.(target);
    };

    let start = null;
    const onDown = (e) => { start = outside(e.target) ? { x: e.clientX, y: e.clientY } : null; };
    const onCancel = () => { start = null; };
    const onUp = (e) => {
      const from = start;
      start = null;
      if (!from || !outside(e.target)) return;
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return; // a drag, not a click
      if (allowed()) latest.current.onDismiss();
    };

    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      const top = openPanels.reduce((best, p) => (
        !best || p.level > best.level || (p.level === best.level && p.at > best.at) ? p : best
      ), null);
      if (top !== entry) return;
      const active = document.activeElement;
      const tag = active?.tagName;
      // Escape inside a field belongs to the field first: it clears or reverts
      // what is being typed, and only a second press closes the panel.
      if ((tag === 'INPUT' || tag === 'TEXTAREA') && ref.current?.contains(active)) {
        active.blur();
        return;
      }
      if (!allowed()) return;
      e.stopPropagation();
      latest.current.onDismiss();
    };

    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('keydown', onKey);
    return () => {
      const i = openPanels.indexOf(entry);
      if (i >= 0) openPanels.splice(i, 1);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [ref, enabled, level]);
}

/** Panel ranks for the Escape stack. Higher answers first. */
export const DISMISS_LEVEL = { dock: 0, panel: 1, region: 2, popover: 3, onboarding: 4 };

/** Focus a dialog heading and keep Tab navigation inside its controls. */
export function useDialogFocus(ref) {
  const titleId = useId();
  useEffect(() => {
    const element = ref.current;
    element?.querySelector('h2')?.focus();
    const trap = (event) => {
      if (event.key !== 'Tab') return;
      const controls = [...element.querySelectorAll('button, input, select, textarea, a[href], [tabindex="0"]')]
        .filter((node) => !node.disabled && node.getClientRects().length > 0);
      const first = controls[0], last = controls[controls.length - 1];
      if (!first) { event.preventDefault(); element.querySelector('h2')?.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !controls.includes(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    element?.addEventListener('keydown', trap);
    return () => element?.removeEventListener('keydown', trap);
  }, [ref]);
  return titleId;
}
