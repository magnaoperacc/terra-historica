import { useEffect, useRef } from 'react';

// Lets the Terra Suite MCP server (worker/exports.js in Terra Cognita) drive this
// app's own exporter. It opens a saved map at /app?export=1 in a browser on the
// server, calls window.__TC_EXPORTER__ and reads the file back out of
// window.__TC_EXPORT_FILE__ in pieces. Both apps answer to the same names.

export const exporting = typeof location !== 'undefined' && new URLSearchParams(location.search).get('export') === '1';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const READY_LIMIT = 45_000;
// An animation of history has a frame for each year unless that is more than this.
const MAX_FRAMES = 150;

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Small enough for an assistant to look at. */
async function previewOf(blob) {
  const image = await createImageBitmap(blob), scale = Math.min(1, 900 / image.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.75);
  return url.slice(url.indexOf(',') + 1);
}

/** `app` is what App knows and can do on this render; the exporter always asks the latest. */
export function useExportService(app) {
  const latest = useRef(app);
  latest.current = app;
  useEffect(() => {
    if (!exporting) return;
    window.__TC_EXPORTER__ = async ({ format, size, legend, year_label, title_and_source, highlight_focus, seconds_per_frame, spin, from_year, to_year, year_step, pixel }) => {
      const now = () => latest.current;
      try {
        for (const start = Date.now(); !now().ready(); await wait(100)) {
          if (now().problem) throw new Error(now().problem);
          if (Date.now() - start > READY_LIMIT) throw new Error('the map took too long to load');
        }
        const animated = ['gif', 'webm'].includes(format), { from: first, to: last } = now().animation;
        const from = from_year ?? (to_year == null ? first : Math.max(0, to_year - 100)), to = to_year ?? (from_year == null ? last : from_year + 100);
        if (animated && now().historical && from >= to) throw new Error('from_year must be before to_year');
        const step = year_step || Math.max(1, Math.ceil((to - from) / MAX_FRAMES));
        if (format === 'pixel') now().setView('map');
        now().setOptions((options) => ({
          ...options, format, scale: size || 2, legend: legend !== false, caption: year_label !== false, includeMeta: title_and_source !== false,
          highlight: highlight_focus !== false, gifSeconds: seconds_per_frame ?? null, gifSpin: spin || 0,
          ...(now().historical ? { from, to, step } : {})
        }));
        // The first drawing, and the move to the area of focus.
        await wait(1500);
        await now().settle();
        if (animated) {
          const { years, secondsPerFrame } = now().animation, seconds = seconds_per_frame ?? secondsPerFrame;
          if (!years.length) throw new Error('an animation needs a map with a timeline');
          if (years.length > 2 * MAX_FRAMES) throw new Error(`the animation would have ${years.length} frames, and the most is ${2 * MAX_FRAMES}. Raise year_step, or ask for fewer years`);
          // A video is recorded as it plays.
          if (format === 'webm' && years.length * seconds > 45) throw new Error(`the video would run ${Math.round(years.length * seconds)} seconds, and the most is 45. Lower seconds_per_frame, raise year_step, or use gif`);
        }
        let file = null;
        now().deliver.current = (name, blob) => { file = { name, blob }; };
        const { PIXEL_DEFAULTS } = await import('./pixelMap.js');
        await now().run(format, { ...PIXEL_DEFAULTS, ...pixel });
        if (!file) { await wait(100); throw new Error(now().message.replace(/^[^—:]*(?:failed: |— )/, '') || 'the export failed'); }
        const still = ['png', 'jpeg', 'pixel'].includes(format);
        window.__TC_EXPORT_FILE__ = await toBase64(file.blob);
        return { name: file.name, length: window.__TC_EXPORT_FILE__.length, preview: still ? await previewOf(file.blob) : null, view: now().fellBack() && format !== 'pixel' ? 'flat instead' : now().view };
      } catch (error) { return { error: error.message }; }
    };
  }, []);
}
