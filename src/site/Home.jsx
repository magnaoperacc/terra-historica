import { useEffect, useRef, useState } from 'react';
import HeroGlobe from './HeroGlobe.jsx';
import { SitePage, SiteLink } from './SiteChrome.jsx';
import ExamplePreview from './ExamplePreview.jsx';
import { AtlasCredit } from '../ui/atlas/AtlasPanels.jsx';

const STEPS = [
  {
    n: '01',
    title: 'Pick a year',
    body: 'Drag the timeline, type a year, or jump to a moment such as the fall of Constantinople. The map shows who held what, from Rome and Han to today.'
  },
  {
    n: '02',
    title: 'Follow a state',
    body: 'Search more than 1,300 states and empires, open one to see its size, status and names over time, and step through the years it was on the map.'
  },
  {
    n: '03',
    title: 'Change the view',
    body: 'Colour the map by form of state, by empire and its colonies, or by size. Spin the 3D globe or choose a 2D projection.'
  },
  {
    n: '04',
    title: 'Export or share',
    body: 'Save an image, animate a stretch of history as a GIF or video, download an interactive map that opens offline, or copy a short link to the year on screen.'
  }
];

// Only what the steps above do not already say.
const FEATURES = [
  {
    title: 'Map your own data',
    body: 'Import a CSV or JSON keyed by region name or code, colour it by any field, and animate it year by year.'
  },
  {
    title: 'World Bank data built in',
    body: 'Map GDP, population, GDP per capita, and life expectancy by year, and open a guide to any present-day country.'
  },
  {
    title: 'Open sources',
    body: 'Borders come from Cliopatria, a scholarly dataset under a Creative Commons licence, and land from Natural Earth, in the public domain. Every map and export credits them.'
  },
  {
    title: 'Ask an AI assistant',
    body: 'Connect Claude, or another assistant that supports MCP, and ask for any year or empire. The map opens beside the chat where the assistant allows it, with a link you can open and share.'
  },
  {
    title: 'You choose what is shared',
    body: 'Your work is saved in your own browser. A copy goes to our server only when you copy a share link, or when you ask an AI assistant to make a map.'
  }
];

/**
 * The demo loads itself once it is scrolled into view. Not on arrival:
 * the globe and the country geometry are several megabytes and take about a second to
 * decode and draw, which would stall the top of the page for visitors who never
 * get this far. A browser asking to save data keeps the button instead.
 */
function ExampleStage() {
  const [shown, setShown] = useState(false);
  const stage = useRef(null);

  useEffect(() => {
    if (navigator.connection?.saveData) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      setShown(true);
    });
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  return (
    <section className="site-shell home-example">
      <div className="home-section-head">
        <h2>Watch a century of borders change</h2>
        <p className="dim">
          The world from 1900 to 2000, a decade at a time, with every state in its own colour
          and its territories in a lighter shade. Drag the globe to turn it, or choose a year
          to stop there. The app has every year from 0 to 2026.
        </p>
      </div>
      <div ref={stage} className="example-stage">
        {shown ? <ExamplePreview /> : (
          <div className="example-placeholder">
            <p>A globe that plays the borders of 1900 to 2000.</p>
            <button className="btn primary" onClick={() => setShown(true)}>Load the demo</button>
            <p className="dim small">Loads a few megabytes of map data.</p>
          </div>
        )}
      </div>
      <AtlasCredit />
    </section>
  );
}

export default function Home({ path }) {
  return (
    <SitePage path={path} wide>
      <section className="site-shell home-hero">
        <div className="home-hero-copy">
          <h1>See the world’s borders in any year.</h1>
          <p className="site-lead">
            Terra Historica is an atlas of states and empires from year 0 to 2026, on a 3D globe
            and on 2D maps. Play the centuries forward, look up any state, and export or
            share what you find. There is nothing to install and no account.
          </p>
        </div>
        <div className="home-hero-art">
          <HeroGlobe />
          <AtlasCredit />
        </div>
      </section>

      <section className="site-shell home-steps" aria-label="How it works">
        {STEPS.map((step) => (
          <article key={step.n} className="home-step">
            <span className="cu-label step-number">{step.n}</span>
            <h3>{step.title}</h3>
            <p className="dim">{step.body}</p>
          </article>
        ))}
      </section>

      <ExampleStage />

      <section className="site-shell home-features" aria-label="Features">
        <div className="home-section-head">
          <h2>Also included</h2>
        </div>
        <div className="feature-grid">
          {FEATURES.map((feature) => (
            <article key={feature.title} className="feature-card">
              <h3>{feature.title}</h3>
              <p className="dim">{feature.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="site-shell home-final">
        <h2>Start with any year.</h2>
        <p className="dim">
          Open the atlas and press play, or bring a spreadsheet and map your own data.
        </p>
        <div className="home-cta">
          <SiteLink to="/app" className="btn primary large">Go to app</SiteLink>
          <SiteLink to="/support" className="btn large">Read the guide</SiteLink>
        </div>
      </section>
    </SitePage>
  );
}
