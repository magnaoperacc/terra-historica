import { useState } from 'react';



import { setRegionFields } from '../../store.js';







/** Arbitrary Label → Value pairs for one region key. */
export function FieldEditor({ regionKey, fields }) {
  const [draftK, setDraftK] = useState('');
  const [draftV, setDraftV] = useState('');

  const updateField = (i, k, v) => setRegionFields(regionKey, fields.map((f, j) => (j === i ? { k, v } : f)));
  const removeField = (i) => setRegionFields(regionKey, fields.filter((_, j) => j !== i));
  const addField = () => {
    if (!draftK.trim()) return;
    setRegionFields(regionKey, [...fields, { k: draftK.trim(), v: draftV.trim() }]);
    setDraftK(''); setDraftV('');
  };

  return (
    <>
      {fields.map((f, i) => (
        <div className="field-row" key={i}>
          <input value={f.k} onChange={(e) => updateField(i, e.target.value, f.v)} placeholder="Label" />
          <input value={f.v} onChange={(e) => updateField(i, f.k, e.target.value)} placeholder="Value" />
          <button className="icon-btn" onClick={() => removeField(i)} title="Remove">✕</button>
        </div>
      ))}
      <div className="field-row">
        <input value={draftK} onChange={(e) => setDraftK(e.target.value)} placeholder="Label (e.g. Population)"
          onKeyDown={(e) => e.key === 'Enter' && addField()} />
        <input value={draftV} onChange={(e) => setDraftV(e.target.value)} placeholder="Value (e.g. 8.4M)"
          onKeyDown={(e) => e.key === 'Enter' && addField()} />
        <button className="icon-btn add" onClick={addField} title="Add field">＋</button>
      </div>
    </>
  );
}
