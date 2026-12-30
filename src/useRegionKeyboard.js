import { useMemo, useRef } from 'react';

/** Shared name-ordered keyboard cursor for both geographic views. */
export function useRegionKeyboard(regions, onHover, onSelect) {
  const ordered = useMemo(() => [...regions].sort((a, b) => a.name.localeCompare(b.name)), [regions]);
  const cursor = useRef(null);
  return (event) => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey || !ordered.length) return;
    let index = ordered.findIndex((region) => region.key === cursor.current);
    if (event.key === 'Enter') {
      event.preventDefault();
      if (index >= 0) onSelect(ordered[index].key);
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      index = index < 0 ? (direction > 0 ? 0 : ordered.length - 1) : (index + direction + ordered.length) % ordered.length;
    } else if (event.key.length === 1 && event.key.trim()) {
      const next = Array.from({length: ordered.length}, (_, offset) => (index + 1 + offset) % ordered.length)
        .find((i) => ordered[i].name.toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()));
      if (next === undefined) return;
      index = next;
    } else return;
    event.preventDefault();
    cursor.current = ordered[index].key;
    onHover(cursor.current);
  };
}
