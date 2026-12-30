import { SearchSelect } from './SearchSelect.jsx';

const CALCULATIONS = [
  ['ratio', 'A / B · ratio'],
  ['difference', 'A − B · difference'],
  ['percent', 'A as % of B']
];

/** The operation picker shared by Explore's comparison and Create's calculated fields. */
export function CalculationSelect({ value, onChange, disabled, yearOverYear = false }) {
  const options = yearOverYear ? [...CALCULATIONS, ['yoy', 'Year-over-year change in A']] : CALCULATIONS;
  return (
    <SearchSelect label="Calculation" value={value} onChange={onChange}
      options={options.map(([id, label]) => ({ value: id, label, disabled: !!disabled?.(id) }))} />
  );
}
