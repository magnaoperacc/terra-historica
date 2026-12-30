import { useRef } from 'react';









import { useDismiss } from '../dismiss.js';
import { DISMISS_LEVEL } from '../dismiss.js';
import { HelpLink } from './HelpLink.jsx';


/**
 * First-visit choice. An empty styling panel on a map with no data in it tells
 * a new user nothing, so the workspace opens with three concrete next steps
 * instead.
 */
export function Onboarding({ onDismiss, onExplore, onImport, onExample }) {
  const ref = useRef(null);
  // Dismissing only closes the card; the click that did it goes wherever it was aimed.
  useDismiss(ref, onDismiss, { level: DISMISS_LEVEL.onboarding });
  return (
    <div className="onboarding" ref={ref} role="region" aria-label="Getting started">
      <div className="onboarding-head">
        <strong>Welcome to Terra Historica</strong>
        <button className="icon-btn" onClick={onDismiss} title="Dismiss" aria-label="Dismiss">✕</button>
      </div>
      <p className="dim small">Start anywhere. Your work is saved in this browser. Copying a share link also saves that map on our server. <HelpLink>Read the guide</HelpLink></p>
      <div className="onboarding-actions">
        <button className="btn" onClick={onExplore}>Just explore the map</button>
        <button className="btn" onClick={onImport}>Import my data</button>
        <button className="btn primary" onClick={onExample}>Try an example dataset</button>
      </div>
    </div>
  );
}
