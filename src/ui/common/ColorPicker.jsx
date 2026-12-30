import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const SWATCHES = ['#ffffff','#000000','#8bb4f7','#2d9bb0','#ef4444','#f97316','#eab308','#22c55e','#14b8a6','#3b82f6','#8b5cf6','#ec4899'];
const valid = value => /^#[0-9a-f]{6}$/i.test(value);

/** Browser-only picker: no native color input or operating-system dialog. */
export function ColorPicker({ value, onChange, label = 'Color', disabled = false }) {
  const [open, setOpen] = useState(false), [draft, setDraft] = useState(value);
  const [position, setPosition] = useState({left:0,top:0});
  const trigger = useRef(null), popup = useRef(null), hex = useRef(null);
  const finish = (color, restore = true) => {
    if(valid(color)) onChange({target:{value:color},currentTarget:{value:color}});
    setOpen(false);
    if(restore) trigger.current?.focus();
  };
  useEffect(() => {
    if(!open) return;
    const dismiss = event => {
      if(!popup.current?.contains(event.target) && !trigger.current?.contains(event.target)) finish(draft,false);
    };
    const key = event => {if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setOpen(false);trigger.current?.focus();}};
    const scroll = event => {if(!popup.current?.contains(event.target)) finish(draft,false);};
    document.addEventListener('scroll',scroll,true);
    document.addEventListener('pointerdown',dismiss,true);
    document.addEventListener('click',dismiss,true);
    document.addEventListener('keydown',key);
    return () => {document.removeEventListener('scroll',scroll,true);document.removeEventListener('pointerdown',dismiss,true);document.removeEventListener('click',dismiss,true);document.removeEventListener('keydown',key);};
  // The draft and callback must be current for outside-click commits.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[open,draft,onChange]);
  useEffect(() => {if(open){hex.current?.focus();hex.current?.select();}},[open]);
  const rgb=valid(draft) ? draft.slice(1).match(/../g).map(h=>parseInt(h,16)) : [0,0,0];
  return <>
    <button type="button" ref={trigger} className="color-picker-trigger" disabled={disabled}
      aria-label={`${label} color`} aria-haspopup="dialog" aria-expanded={open}
      style={{backgroundColor:value}} onClick={() => {
        const rect=trigger.current.getBoundingClientRect();
        setPosition({left:Math.max(8,Math.min(rect.left,window.innerWidth-264)),top:Math.max(8,Math.min(rect.bottom+6,window.innerHeight-310))});
        setDraft(value);setOpen(!open);
      }}><span className="sr-only">{value}</span></button>
    {open && createPortal(<div ref={popup} data-panel-keep role="dialog" aria-label={`${label} color picker`}
      className="color-picker-popover" style={position} onBlur={event => {
        if(event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && event.relatedTarget!==trigger.current) finish(draft,false);
      }}>
      <strong>{label}</strong>
      <div className="color-picker-swatches">{SWATCHES.map(color=><button type="button" key={color}
        aria-label={`Choose ${color}`} style={{backgroundColor:color}} onClick={()=>finish(color)} />)}</div>
      <label className="control-label">Hex color<input ref={hex} value={draft} maxLength={7} spellCheck={false}
        onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter' && valid(draft)){e.preventDefault();finish(draft);}}} /></label>
      <div className="color-picker-rgb">{['Red','Green','Blue'].map((name,index)=><label key={name}>{name}
        <input type="number" min={0} max={255} value={rgb[index]} onChange={e=>{
          const next=[...rgb];next[index]=Math.max(0,Math.min(255,Math.round(Number(e.target.value)||0)));
          setDraft('#'+next.map(n=>n.toString(16).padStart(2,'0')).join(''));
        }} /></label>)}</div>
      <button type="button" className="btn primary wide" disabled={!valid(draft)} onClick={()=>finish(draft)}>Apply color</button>
    </div>,document.body)}
  </>;
}
