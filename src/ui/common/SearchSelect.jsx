import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { filterOptions, placePopup, stepActive } from '../../optionSearch.js';
import { useDismiss, DISMISS_LEVEL } from '../dismiss.js';

const SHORT_LIST = 8;

/**
 * The workspace's only dropdown: a button that opens a search box over a list.
 *
 * `options` are `{ value, label, disabled }`, and `onChange` receives the value
 * itself, not an event. `hideLabel` keeps the label for screen readers only.
 *
 * The list stays inside its panel in the DOM, so outside-click dismissal and a
 * dialog's focus trap still treat it as part of that panel. The popover
 * attribute lifts it above everything visually, so no scrolling panel or table
 * can clip it. Its transparent backdrop takes the outside click, so closing the
 * list does not also close the panel or pan the map.
 */
export function SearchSelect({ label, hideLabel = false, value, options, onChange, className = '', title, placeholder = 'Choose…' }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [place, setPlace] = useState(null);
  const id = useId();
  const root = useRef(null), trigger = useRef(null), popup = useRef(null), card = useRef(null), input = useRef(null);
  const results = open ? filterOptions(options, query) : [];
  const selected = options.find((option) => option.value === value);

  const search = (text) => {
    setQuery(text);
    setActive(stepActive(filterOptions(options, text), -1, 1));
  };
  const show = (text = '') => {
    search(text);
    const current = options.findIndex((option) => option.value === value);
    if (!text && current >= 0) setActive(current);
    setOpen(true);
  };
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const choose = (option) => {
    if (!option || option.disabled) return;
    close();
    if (option.value !== value) onChange(option.value);
  };
  useDismiss(root, close, { enabled: open, level: DISMISS_LEVEL.popover });

  useLayoutEffect(() => {
    if (!open) return undefined;
    const node = popup.current, viewport = window.visualViewport;
    if (node.showPopover && !node.matches(':popover-open')) node.showPopover();
    const position = () => setPlace(placePopup(trigger.current.getBoundingClientRect(), viewport
      ? { left: viewport.offsetLeft, top: viewport.offsetTop, width: viewport.width, height: viewport.height }
      : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }));
    position();
    // On a touch screen, focusing the search box raises a keyboard over half the
    // page. A short list is readable without that, so wait for a tap on the box.
    const touch = window.matchMedia('(pointer: coarse)').matches;
    const target = touch && options.length <= SHORT_LIST ? card.current : input.current;
    target.focus({ preventScroll: true });
    const end = input.current.value.length;
    if (target === input.current) target.setSelectionRange(end, end);
    window.addEventListener('resize', position);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    return () => {
      window.removeEventListener('resize', position);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  // Opening is the event here; options changing under an open list must not steal focus.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, query, id]);

  const onTriggerKey = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); show(); }
    // Typing on the closed control starts the search, as a native select would.
    else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault(); show(event.key);
    }
  };
  const onPopupKey = (event) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(stepActive(results, active, event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' && !event.target.closest('button')) { event.preventDefault(); choose(results[active]); }
    // Tab leaves from the button, so the order is the one the page shows.
    // A dialog's focus trap may already have moved focus; leave it there.
    else if (event.key === 'Tab') {
      if (event.shiftKey) event.preventDefault();
      else if (event.defaultPrevented) { setOpen(false); return; }
      close();
    }
    else if (event.key.length === 1 && event.target === card.current) input.current.focus();
  };

  return (
    <div className={`search-select ${hideLabel ? '' : 'control-label'} ${className}`} ref={root} title={title}>
      <label id={`${id}-label`} htmlFor={`${id}-trigger`} className={hideLabel ? 'sr-only' : undefined}>{label}</label>
      <button type="button" id={`${id}-trigger`} ref={trigger} className="search-select-trigger"
        aria-labelledby={`${id}-label ${id}-value`} aria-haspopup="dialog" aria-expanded={open}
        aria-controls={open ? `${id}-popup` : undefined} onClick={() => show()} onKeyDown={onTriggerKey}>
        <span id={`${id}-value`} className="search-select-value">{selected?.label ?? placeholder}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div id={`${id}-popup`} ref={popup} popover="manual" className="search-select-popup"
          onKeyDown={onPopupKey} onClick={(event) => { if (event.target === popup.current) close(); }}>
          <div ref={card} role="dialog" aria-labelledby={`${id}-label`} tabIndex={-1} className="search-select-card"
            style={place ? {
              left: place.left, width: place.width, maxHeight: place.maxHeight, top: place.top,
              bottom: place.bottomEdge == null ? undefined : window.innerHeight - place.bottomEdge
            } : undefined}>
            <div className="search-select-head" aria-hidden="true">{label}</div>
            <div className="search-select-bar">
              <input ref={input} type="search" role="combobox" aria-label={`Search ${label}`} placeholder="Search…"
                aria-expanded="true" aria-autocomplete="list" aria-controls={`${id}-list`}
                aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
                autoComplete="off" spellCheck={false} value={query} onChange={(event) => search(event.target.value)} />
              <button type="button" className="icon-btn search-select-close" aria-label={`Close ${label}`} onClick={close}>✕</button>
            </div>
            <div id={`${id}-list`} role="listbox" aria-labelledby={`${id}-label`} className="search-select-list">
              {results.map((option, index) => (
                <div key={option.value} id={`${id}-${index}`} role="option" aria-selected={option.value === value}
                  aria-disabled={option.disabled || undefined} className={index === active ? 'active' : undefined}
                  onPointerDown={(event) => { if (event.pointerType === 'mouse') event.preventDefault(); }}
                  onPointerMove={() => { if (!option.disabled && index !== active) setActive(index); }}
                  onClick={() => choose(option)}>{option.label}</div>
              ))}
            </div>
            <div role="status" className={results.length ? 'sr-only' : 'search-select-empty'}>
              {results.length ? `${results.length} ${results.length === 1 ? 'option' : 'options'}` : `Nothing matches “${query}”.`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
