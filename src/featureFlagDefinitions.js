export const FEATURE_FLAGS = Object.freeze({
  timeline: { label: 'Timeline', default: true, description: 'Show the data timeline and playback controls.' },
  export_to_url: { label: 'Export to URL', default: true, description: 'Allow copying shareable and view-only URLs.' },
  contribute: { label: 'Contribute', default: false, description: 'Let visitors report borders that are wrong. Off, only you can.' }
});
export const DEFAULT_FEATURE_FLAGS = Object.freeze(Object.fromEntries(Object.entries(FEATURE_FLAGS).map(([key, flag]) => [key, flag.default])));
export function normalizeFeatureFlags(flags) {
  return Object.fromEntries(Object.entries(DEFAULT_FEATURE_FLAGS).map(([key, fallback]) => [key, typeof flags?.[key] === 'boolean' ? flags[key] : fallback]));
}
