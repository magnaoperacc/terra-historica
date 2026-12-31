import { forwardRef, useEffect, useState } from 'react';
import { BrandLockup, ParentBrand } from './Brand.jsx';
import { ThemeSwitch } from '../ui.jsx';
import { navigate } from '../router.js';
import { APP_NAME, PAGE_META } from './seo.js';

const NAV = [
  { path: '/', label: 'Home' },
  { path: '/app', label: 'App' },
  { path: '/about', label: 'About' },
  { path: '/support', label: 'Support' }
];


/**
 * An in-app link that still behaves like a link (middle-click, copy, open).
 *
 * Ref-forwarding so a caller can read the anchor's own live state — the hero
 * globe asks it whether it is `:hover`ed rather than tracking pointer events.
 */
export const SiteLink = forwardRef(function SiteLink({ to, children, className = '', ...rest }, ref) {
  return (
    <a
      ref={ref}
      href={to}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
});

export function SiteHeader({ path }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="site-header">
      <div className="site-shell site-header-inner">
        <span className="site-brand">
          <BrandLockup className="site-brand-lockup" />
        </span>

        <button
          className="btn site-menu-toggle"
          aria-expanded={open}
          aria-controls="site-nav"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Close' : 'Menu'}
        </button>

        <nav id="site-nav" className={`site-nav ${open ? 'open' : ''}`} aria-label="Primary">
          {NAV.map((item) => (
            <SiteLink
              key={item.path}
              to={item.path}
              className={`site-nav-link ${path === item.path ? 'current' : ''}`}
              aria-current={path === item.path ? 'page' : undefined}
            >
              {item.label}
            </SiteLink>
          ))}
          <ThemeSwitch />
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-shell site-footer-inner">
        <div>
          <strong>Terra Historica</strong>
          <p className="dim small">
            The world’s borders in any year, on interactive 2D and 3D maps. Your work is saved in your
            browser. A map is saved on our server only when you copy a share link or ask an AI
            assistant to make one.
          </p>
        </div>
        <nav aria-label="Footer">
          <SiteLink to="/app">App</SiteLink>
          <SiteLink to="/about">About</SiteLink>
          <SiteLink to="/support">Support</SiteLink>
        </nav>
        <div>
          <ParentBrand />
          <p className="dim small">Historical borders adapted from <a href="https://doi.org/10.5281/zenodo.14714684" target="_blank" rel="noreferrer">Cliopatria</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>). Geography from Natural Earth (public domain). <SiteLink to="/about#sources">All sources</SiteLink></p>
        </div>
      </div>
    </footer>
  );
}

/** Header, page, footer — the shell every public page shares. */
export function SitePage({ path, title, lead, children, wide = false }) {
  useEffect(() => {
    document.title = PAGE_META[path].title;
    return () => { document.title = APP_NAME; }; // For the workspace, which sets no title of its own.
  }, [path]);

  return (
    <div className="site">
      <a className="skip-link" href="#site-main">Skip to content</a>
      <SiteHeader path={path} />
      <main id="site-main" className={`site-main ${wide ? 'wide' : ''}`} tabIndex={-1}>
        {(title || lead) && (
          <div className="site-shell site-intro">
            {title && <h1>{title}</h1>}
            {lead && <p className="site-lead">{lead}</p>}
          </div>
        )}
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
