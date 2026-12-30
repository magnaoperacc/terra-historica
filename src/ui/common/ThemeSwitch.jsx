import { useStore, set } from '../../store.js';







// --- theme switch ---------------------------------------------------------------

export const SunIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="4.2" />
    <g strokeLinecap="round">
      <path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6" />
    </g>
  </svg>
);

// Half-filled display: the OS decides, so half the screen is light and half dark.
export const SystemIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="2.8" y="4.5" width="18.4" height="13" rx="2.4" />
    <path d="M12 4.5h6.8a2.4 2.4 0 0 1 2.4 2.4v8.2a2.4 2.4 0 0 1-2.4 2.4H12z" className="icon-fill" />
    <path d="M8.5 20.6h7" strokeLinecap="round" />
  </svg>
);

export const MoonIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M20.4 14.6A8.6 8.6 0 0 1 9.4 3.6a8.6 8.6 0 1 0 11 11z" strokeLinejoin="round" />
  </svg>
);

export const THEME_OPTIONS = [
  { value: 'light', label: 'Light', icon: SunIcon },
  { value: 'system', label: 'System', icon: SystemIcon },
  { value: 'dark', label: 'Dark', icon: MoonIcon }
];

/** Segmented light / system / dark control. */
export function ThemeSwitch() {
  const { themePreference, theme } = useStore((s) => s);
  return (
    <div className="theme-switch" role="radiogroup" aria-label="Color theme">
      {THEME_OPTIONS.map((o) => {
        const active = themePreference === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`theme-option ${active ? 'active' : ''}`}
            onClick={() => set({ themePreference: o.value })}
            title={o.value === 'system' ? `Match the system theme (currently ${theme})` : `${o.label} theme`}
            aria-label={o.value === 'system' ? `System theme, currently ${theme}` : `${o.label} theme`}
          >
            {o.icon}
          </button>
        );
      })}
    </div>
  );
}
