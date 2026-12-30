import { isStandalone } from './exportedMap.js';
import { decodeState, encodeState } from './share.js';

// Share links. The map is saved on the server and the link carries only its id
// (/app#m=...). The offline edition has no server to ask.

/** Open the map behind a link. */
export async function loadSavedMap(id) {
  if (isStandalone) throw new Error('it needs the online version of Terra Historica');
  let response;
  try { response = await fetch(`/api/maps/${encodeURIComponent(id)}`); }
  catch { throw new Error('check your connection and try again'); }
  if (response.status === 404) throw new Error('the map has expired, or the link is incomplete');
  if (!response.ok) throw new Error('the map could not be loaded, try again in a moment');
  return decodeState((await response.json()).state);
}

const REASONS = {
  413: 'the map is too large for a link. Download the JSON project and send that instead',
  429: 'too many links were made in the last minute. Wait a minute, then try again',
  507: 'no more links can be saved today. Try again tomorrow, or download the JSON project and send that instead'
};

// Copying the same map again gives the same link instead of saving it twice.
let last = { state: '', url: '' };

/** Save what is on screen and return a link to it. */
export async function createShareLink(state, options) {
  const encoded = await encodeState(state, options);
  if (encoded === last.state) return last.url;
  let response;
  try { response = await fetch('/api/maps', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: encoded }); }
  catch { throw new Error('check your connection and try again'); }
  const id = response.status === 201 && (await response.json()).id;
  if (!id) throw new Error(REASONS[response.status] || 'the map could not be saved. Try again in a moment, or download the JSON project');
  last = { state: encoded, url: `${location.origin}/app#m=${id}` };
  return last.url;
}
