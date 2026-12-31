import { loadData } from './geo.js';
import { isStandalone } from './exportedMap.js';
import { DATA_FILES } from './datasets.js';
import { validateWBSnapshot } from './worldBank.js';

const sameCrosswalk = (a, b) => a.geographyHash === b.geographyHash && JSON.stringify(a.entries) === JSON.stringify(b.entries);
async function cache(action, snapshot) {
  if (typeof indexedDB === 'undefined') return null;
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('terra-historica-wdi-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('snapshots');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('snapshots', action === 'get' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('snapshots');
      const request = action === 'get' ? store.get('current') : store.put(snapshot, 'current');
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Snapshot cache update aborted.'));
    });
  } finally { db.close(); }
}
export async function loadWorldBank() {
  const bundled = validateWBSnapshot(await loadData('world-bank-wdi'));
  if (isStandalone) return bundled;
  try {
    const saved = validateWBSnapshot(await cache('get'));
    if (sameCrosswalk(saved.crosswalk, bundled.crosswalk) && saved.retrievedAt > bundled.retrievedAt) return saved;
  } catch { /* A missing, corrupt or incompatible cache never displaces the bundle. */ }
  return bundled;
}
/** Refresh only a published, validated package; never mutate a scene implicitly. */
export async function refreshWorldBank(current, signal) {
  if (isStandalone) throw new Error('Offline edition uses its bundled dated snapshot.');
  const response = await fetch(`/${DATA_FILES['world-bank-wdi']}`, { cache: 'no-store', signal });
  if (!response.ok) throw new Error(`Snapshot update failed: HTTP ${response.status}. Your current data is still available.`);
  const next = validateWBSnapshot(await response.json());
  if (!sameCrosswalk(next.crosswalk, current.crosswalk)) throw new Error('The update changes geography or country identities; install a matching application release.');
  if (next.retrievedAt < current.retrievedAt) throw new Error('The published snapshot is older than your cache; current data retained.');
  await cache('put', next);
  return next;
}
