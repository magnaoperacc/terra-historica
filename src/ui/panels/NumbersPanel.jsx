import { useStore, commit, getState } from '../../store.js';







// --- map appearance ------------------------------------------------------------

/**
 * Numbers drawn over the map.
 *
 * Lives beside the colouring controls because that is what it labels: the
 * values shown are the coloured field's own. The flags are stored on
 * `timeline` for the same reason they always were — saved projects have them
 * there, and moving them would silently lose the setting on every existing one.
 */
export function NumbersPanel({ hasField }) {
  const timeline = useStore((s) => s.timeline);
  const update = (patch) => commit({ timeline: { ...getState().timeline, ...patch } });
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={!!timeline.showValues} disabled={!hasField}
          onChange={(e) => update({ showValues: e.target.checked })} />
        Show numbers on the map
      </label>
      <label className="check">
        <input type="checkbox" checked={timeline.compactValues !== false}
          disabled={!hasField || !timeline.showValues}
          onChange={(e) => update({ compactValues: e.target.checked })} />
        Shorten them — 18.3T instead of 18,295,019,000,000
      </label>
      <div className="dim small">
        {hasField
          ? 'The most significant values are drawn first; the rest are dropped where they would overlap.'
          : 'Colour the map by a field first — the numbers shown are that field’s.'}
      </div>
    </>
  );
}
