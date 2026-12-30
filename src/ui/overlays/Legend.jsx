export function Legend({ legend }) {
  if (!legend) return null;
  if (legend.kind === 'categorical') return (
    <div className="legend" aria-label={`${legend.title} legend`}>
      <strong>{legend.title}</strong>
      <div className="legend-categories">{legend.items.slice(0, 12).map((item) => (
        <div key={item.label}><i style={{ background: item.color }} /> <span>{item.label}</span></div>
      ))}</div>
      {legend.items.length > 12 && <div className="dim small">+{legend.items.length - 12} more</div>}
      <div className="legend-no-data"><i style={{ background: legend.noData }} /> No data</div>
    </div>
  );
  const stops = Array.from({ length: 9 }, (_, i) => legend.ramp(i / 8));
  return (
    <div className="legend" aria-label={`${legend.title} legend`}>
      <strong>{legend.title}</strong>
      <div className="legend-gradient" style={{ background: `linear-gradient(90deg, ${stops.join(',')})` }} />
      <div className="legend-labels"><span>{legend.labels[0]}</span><span>{legend.labels[1]}</span><span>{legend.labels[2]}</span></div>
      <div className="legend-no-data"><i style={{ background: legend.noData }} /> No data</div>
    </div>
  );
}
