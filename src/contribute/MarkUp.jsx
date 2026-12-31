import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { DISMISS_LEVEL, useDialogFocus, useDismiss } from '../ui/dismiss.js';
import { setDraft, getDraft, useDraft } from './draft.js';
import { drawStrokes } from './picture.js';

/** The captured picture with the marks on it. */
export function MarkedPicture({ className, ...props }) {
  const { capture, strokes } = useDraft();
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current, context = canvas.getContext('2d');
    canvas.width = capture.canvas.width; canvas.height = capture.canvas.height;
    context.drawImage(capture.canvas, 0, 0);
    drawStrokes(context, strokes, canvas.width);
  }, [capture, strokes]);
  return <canvas ref={ref} className={className} role="img" aria-label="The map you captured, with your marks" {...props} />;
}

/** The picture as large as the window allows, to circle the border on. */
export function MarkUp({ onClose, onRetake }) {
  const { capture, strokes } = useDraft();
  const ref = useRef(null), drawing = useRef(false);
  const titleId = useDialogFocus(ref);
  useDismiss(ref, onClose, { level: DISMISS_LEVEL.onboarding });
  const at = event => {
    const box = event.currentTarget.getBoundingClientRect();
    return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.width];
  };
  const end = () => { drawing.current = false; };
  return createPortal(<div className="contribute-overlay">
    <section className="contribute-markup" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
      <div><h2 id={titleId} tabIndex={-1}>Circle the border you mean</h2>
        <p className="dim small">Draw on the picture around the part that is wrong.</p></div>
      <div className="contribute-canvas"><MarkedPicture style={{ '--ratio': capture.canvas.width / capture.canvas.height }}
        onPointerDown={event => {
          if (event.button) return;
          event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); drawing.current = true;
          setDraft({ strokes: [...getDraft().strokes, [at(event)]] });
        }}
        onPointerMove={event => {
          if (!drawing.current) return;
          const all = getDraft().strokes, last = all.at(-1), point = at(event), from = last.at(-1);
          if (Math.hypot(point[0] - from[0], point[1] - from[1]) > 0.003) setDraft({ strokes: [...all.slice(0, -1), [...last, point]] });
        }} onPointerUp={end} onPointerCancel={end} /></div>
      <div className="contribute-actions">
        <button type="button" className="btn" onClick={onRetake}>Retake</button>
        <button type="button" className="btn" disabled={!strokes.length} onClick={() => setDraft({ strokes: strokes.slice(0, -1) })}>Undo mark</button>
        <button type="button" className="btn primary" onClick={onClose}>{strokes.length ? 'Use this picture' : 'Use without a mark'}</button>
      </div>
    </section>
  </div>, document.body);
}
