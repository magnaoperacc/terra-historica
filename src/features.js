import { exportedMap, isStandalone } from './exportedMap.js';
import { useEffect, useSyncExternalStore } from 'react';
import { DEFAULT_FEATURE_FLAGS, normalizeFeatureFlags } from './featureFlagDefinitions.js';

let flags = exportedMap ? normalizeFeatureFlags(exportedMap.flags) : DEFAULT_FEATURE_FLAGS;
const listeners = new Set();
export function applyFeatureFlags(value) {
  const next = normalizeFeatureFlags(value);
  if (Object.keys(next).every(key => next[key] === flags[key])) return;
  flags = next;
  listeners.forEach(listener => listener());
}
export async function refreshFeatureFlags() {
  if (typeof location === 'undefined' || isStandalone) return flags;
  try {
    const response = await fetch('/api/features', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (response.ok && response.headers.get('content-type')?.includes('application/json')) applyFeatureFlags(await response.json());
  } catch { /* Offline/static builds keep their existing defaults or last known values. */ }
  return flags;
}
export const getFeatureFlags = () => flags;
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export function useFeatureFlags() {
  const value = useSyncExternalStore(subscribe, () => flags, () => DEFAULT_FEATURE_FLAGS);
  useEffect(() => {
    refreshFeatureFlags();
    if (isStandalone) return;
    const timer = setInterval(() => { if (!document.hidden) refreshFeatureFlags(); }, 60000);
    window.addEventListener('focus', refreshFeatureFlags);
    return () => { clearInterval(timer); window.removeEventListener('focus', refreshFeatureFlags); };
  }, []);
  return value;
}
