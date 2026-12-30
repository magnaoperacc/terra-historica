// How the landing page's demo plays: once through the years, stopping at the
// last. Plain functions, so the rules can be tested without a browser.

import { DEFAULT_ATLAS_VIEW } from '../atlas/model.js';

/** Every state in a colour of its own, and what it holds in a lighter shade of it. */
export const DEMO_VIEW = Object.freeze({ ...DEFAULT_ATLAS_VIEW, lens: 'distinct', colonies: true });

/** Milliseconds each year stays on screen. */
export const DEMO_STEP = 2000;

export const demoStart = reducedMotion => ({ index: 0, playing: !reducedMotion });

export function demoReducer(state, action) {
  switch (action.type) {
    case 'tick': {
      if (!state.playing || state.index >= action.last) return state;
      const index = state.index + 1;
      return { index, playing: index < action.last };
    }
    case 'toggle':
      if (state.playing) return { ...state, playing: false };
      return { index: state.index >= action.last ? 0 : state.index, playing: true };
    case 'pick': return { index: action.index, playing: false };
    case 'stop': return state.playing ? { ...state, playing: false } : state;
    default: return state;
  }
}
