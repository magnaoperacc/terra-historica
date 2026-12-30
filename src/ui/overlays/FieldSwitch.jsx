import { useMemo } from 'react';



import { useStore, commit, getState } from '../../store.js';
import { switchableFields } from '../../timeline.js';




import { exportedMap } from '../../exportedMap.js';
import { SearchSelect } from '../common/SearchSelect.jsx';


// --- field switch ---------------------------------------------------------------

/**
 * Which column of a multi-column dataset is on the map.
 *
 * Deliberately narrow. It appears only when there is a real choice to make —
 * two or more fields in ordinary imported data — and never while a timeline is
 * loaded, because a timeline's measure is chosen in the timeline dock, beside
 * the controls that play it. Offering both here produced a switch that listed a
 * timeline's placeholder name next to a real column and looked like a bug,
 * because it was one.
 *
 * Not offered on a view-only link: the scale belongs to the measure, so
 * switching would drop the clamps and category colours the sharer set. An exported map carries every measure to be
 * explored, so it keeps the switch; reopening the file restores the original.
 */
export function FieldSwitch({ fields }) {
  const { timeline, choropleth, viewOnly } = useStore((s) => s);
  const options = useMemo(() => switchableFields(fields, timeline), [fields, timeline]);

  if ((viewOnly && !exportedMap) || !options.length) return null;

  const choose = (name) => {
    const field = options.find((option) => option.field === name);
    const st = getState();
    commit({
      choropleth: {
        ...st.choropleth,
        field: field.field,
        kind: field.kind,
        ramp: field.kind === 'categorical' ? 'categories' : (st.choropleth.ramp || 'blues'),
        // Clamps and category colours belong to the measure they were set on.
        min: null, max: null, midpoint: null, categoryColors: {}
      }
    });
  };

  return (
    // `data-panel-keep` marks this as chrome rather than "outside": opening it
    // must not dismiss whatever panel the user already had open, which is the
    // whole point of a control that floats over the map.
    <div className="field-switch" data-panel-keep>
      <SearchSelect label="Showing" className="inline" placeholder="Nothing" value={choropleth.field} onChange={choose}
        options={options.map(({ field }) => ({ value: field, label: field }))} />
    </div>
  );
}
