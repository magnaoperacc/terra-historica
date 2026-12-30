import { MagnaOperaLink, ParentBrand } from './Brand.jsx';
import { SitePage } from './SiteChrome.jsx';
import { ATLAS_CHANGES, ATLAS_LIMITS } from '../atlas/sources.js';
import { useEffect } from 'react';
import { CONTACT_LINKS } from './contact.js';

export default function About({ path }) {
  // The browser looks for #sources before React has drawn it.
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);

  return (
    <SitePage
      path={path}
      title="About Terra Historica"
      lead="A passion project about history, geography, and how the map came to look the way it does."
    >
      <div className="site-shell prose">
        <ParentBrand />
        <p>
          Terra Historica is my passion project. I’m obsessed with geography and history, and I
          wasn’t able to find an atlas that brought together the flexibility, visual quality,
          and ease of exploration I wanted—so I started building one.
        </p>
        <p>
          It shows the world’s states and empires in any year from 0 to 2026, on a 3D globe and
          on 2D maps, and it can map your own data or World Bank figures in the same workspace.
        </p>
        <p>
          Terra Historica is part of{' '}
          <MagnaOperaLink>Magna Opera</MagnaOperaLink>, and shares its maps and tools
          with <a href="https://terracognita.magnaopera.cc/" target="_blank" rel="noreferrer">Terra Cognita</a>. Magna Opera is
          where I make other focused tools for exploring data and answering interesting
          questions.
        </p>

        <h2>How it is built</h2>
        <p>
          The app runs in your browser, and there is no account. Your work is saved in your browser.
          A map is also <a href="/support#sharing">saved on our server</a> when you copy a share
          link to it, or when you <a href="/support#ai">ask an AI assistant</a> to make one.
          The <a href="https://terracognita.magnaopera.cc/docs/mcp">Terra Suite MCP documentation</a> covers setup and every tool.
        </p>

        <h2 id="sources">Sources</h2>
        <ul>
          <li>
            <strong>Historical borders</strong>: adapted from{' '}
            <a href="https://doi.org/10.5281/zenodo.14714684" target="_blank" rel="noreferrer">Cliopatria v0.1.3</a>,
            by James S. Bennett and colleagues for the Seshat Global History Databank, under
            the <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">Creative Commons Attribution 4.0 licence</a>. It is
            described in <a href="https://www.nature.com/articles/s41597-025-04516-9" target="_blank" rel="noreferrer">Scientific Data (2025)</a>.
            Its authors do not endorse this site.
          </li>
          <li>
            <strong>Land, coastlines, rivers and lakes</strong>: <a href="https://www.naturalearthdata.com" target="_blank" rel="noreferrer">Natural Earth</a>,
            in the public domain. It also supplies the outlines of small or missing states and territories.
          </li>
          <li>
            <strong>Present-day figures</strong>: <a href="https://data.worldbank.org" target="_blank" rel="noreferrer">World Bank</a> World Development
            Indicators and the CIA World Factbook. Each measure lists its own provider and licence in the app.
          </li>
          <li><strong>Year notes</strong>: the landmark events beside the map were written for this site.</li>
        </ul>
        <h3>What was changed</h3>
        <ul>{ATLAS_CHANGES.map((text) => <li key={text}>{text}</li>)}</ul>
        <h3>How to read the borders</h3>
        <ul>{ATLAS_LIMITS.map((text) => <li key={text}>{text}</li>)}</ul>

        {!!CONTACT_LINKS.length && <>
          <h2>Elsewhere</h2>
          <ul className="link-list">
            {CONTACT_LINKS.map((link) => (
              <li key={link.label}>
                <span className="cu-label">{link.label}</span>
                <a href={link.href} target="_blank" rel="noreferrer">{link.href}</a>
              </li>
            ))}
          </ul>
        </>}
      </div>
    </SitePage>
  );
}
