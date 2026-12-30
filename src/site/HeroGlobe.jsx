import { useEffect, useRef, useState } from 'react';
import { SiteLink } from './SiteChrome.jsx';
import { createSpin, heroPaths, HERO_SIZE } from './hero.js';
import land from './hero-land.json';

// ---------------------------------------------------------------------------
// The turning globe beside the landing page headline, and the way into the app.
//
// Its land comes from `scripts/prepare-hero-land.mjs`: the 110m Natural Earth
// countries dissolved to one shape, simplified hard and rounded to a tenth of a
// degree — 39 KB, against the several megabytes the workspace loads. The page
// deliberately does not pay that on arrival (see `ExampleStage`, which waits
// until it is scrolled into view for the same reason), and at this size nothing
// finer would be visible anyway.
//
// It is inline SVG rather than an <img>, which is what makes it theme-aware for
// free: the `--cu-*` tokens resolve against the live document, so the light and
// dark switch repaints it along with everything else.
//
// The whole sphere is one link. The anchor is a circular full-bleed overlay
// written *before* the artwork, so plain sibling selectors can light the land
// and the pill on `:hover` — no `:has()`, and no JavaScript at all between
// pointing at the globe and it responding.
//
// Resting the cursor on it is an easter egg: it spins faster and
// faster for as long as it is held (see `SPIN`), and unwinds when the pointer
// leaves.
//
// The geometry and the rotation clock live in `hero.js`, where they can be
// measured by a test.
// ---------------------------------------------------------------------------

export default function HeroGlobe() {
  const [rotation, setRotation] = useState(0);
  const link = useRef(null);
  const host = useRef(null);
  const frame = useRef(0);

  useEffect(() => {
    // A decorative background that spins forever is exactly the kind of motion
    // the preference exists to stop. The link still responds to a pointer; only
    // the rotation is dropped.
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    // Hover is read off the element itself rather than tracked through pointer
    // events. React's delegated listeners only see a `pointerover` once the
    // document has been interacted with in some embeddings, which left the
    // globe ignoring the pointer until the page had been clicked; `:hover` is
    // the browser's own answer and is true from the first pointer move.
    // `(hover: hover)` keeps a touch device — where `:hover` sticks after a tap
    // — on the idle rate, and `:focus-visible` gives a keyboard the same
    // response a pointer gets.
    const canHover = matchMedia('(hover: hover)');
    const pointed = () => canHover.matches && !!link.current?.matches(':hover');
    const focused = () => !!link.current?.matches(':focus-visible');

    const spin = createSpin();
    let running = false;
    let onScreen = true;

    const step = (now) => {
      const held = pointed();
      const degrees = spin.step(now, held || focused(), held);
      if (degrees) setRotation((previous) => (previous + degrees) % 360);
      frame.current = requestAnimationFrame(step);
    };

    // Nothing turns unless it is both visible and on screen. requestAnimationFrame
    // already pauses in a background tab, but the callback is still queued the
    // instant the tab returns, and scrolling past the hero should cost nothing
    // either.
    const sync = () => {
      const should = onScreen && !document.hidden;
      if (should === running) return;
      running = should;
      if (should) { spin.reset(); frame.current = requestAnimationFrame(step); }
      else cancelAnimationFrame(frame.current);
    };

    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      sync();
    }, { threshold: 0 });
    if (host.current) observer.observe(host.current);
    document.addEventListener('visibilitychange', sync);
    sync();

    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      cancelAnimationFrame(frame.current);
    };
  }, []);

  const paths = heroPaths(land, rotation);

  return (
    <div ref={host} className="hero-globe">
      <SiteLink to="/app" className="hero-globe-link" ref={link}>
        <span className="hero-globe-cta">Go to app <span aria-hidden="true">→</span></span>
      </SiteLink>
      <svg viewBox={`0 0 ${HERO_SIZE} ${HERO_SIZE}`} width={HERO_SIZE} height={HERO_SIZE}
        focusable="false" aria-hidden="true">
        <circle className="hero-globe-face" cx={HERO_SIZE / 2} cy={HERO_SIZE / 2} r={HERO_SIZE / 2 - 2} />
        <path className="hero-globe-land" d={paths.land} />
        <path className="hero-globe-grid" d={paths.graticule} />
        <path className="hero-globe-rim" d={paths.rim} />
      </svg>
    </div>
  );
}
