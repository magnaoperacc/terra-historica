import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ATLAS_END, ATLAS_START, DEFAULT_ATLAS_VIEW, clampAtlasYear, normalizeAtlasView,
  ATLAS_SPEED_MAX_YPS, ATLAS_SPEED_MIN_YPS, ATLAS_SPEED_STEP,
  commitAtlasSpeed, commitAtlasYear, formatAtlasSpeed, secondsPerYearFromYears, yearsPerSecondFromSpeed
} from '../src/atlas/model.js';

const panels = readFileSync(new URL('../src/ui/atlas/AtlasPanels.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/ui/atlas/atlas.css', import.meta.url), 'utf8');

// --- speed is stored as seconds per year, shown as years per second ----------
assert.equal(DEFAULT_ATLAS_VIEW.speed, 0.22, 'the stored default stays the old 4.5 years/s preset');
assert.equal(yearsPerSecondFromSpeed(1), 1);
assert.equal(yearsPerSecondFromSpeed(0.5), 2);
assert.equal(yearsPerSecondFromSpeed(0.22), 1 / 0.22);
assert.equal(yearsPerSecondFromSpeed(0.09), 1 / 0.09);
assert.equal(secondsPerYearFromYears(1), 1);
assert.equal(secondsPerYearFromYears(2), 0.5);
assert.equal(secondsPerYearFromYears(4.5), 1 / 4.5);
assert.equal(secondsPerYearFromYears(50), 0.02);
assert.equal(ATLAS_SPEED_MIN_YPS, 0.5);
assert.equal(ATLAS_SPEED_MAX_YPS, 50);
assert.equal(ATLAS_SPEED_STEP, 0.5);

assert.equal(formatAtlasSpeed(1), '1');
assert.equal(formatAtlasSpeed(0.5), '2');
assert.equal(formatAtlasSpeed(0.22), '4.5', 'the old default preset still reads as 4.5 years/s');
assert.equal(formatAtlasSpeed(0.09), '11', 'the old fast preset still reads as 11 years/s');
assert.equal(formatAtlasSpeed(1 / 3), '3');
assert.equal(formatAtlasSpeed(1 / 7.5), '7.5');

// Old share links, projects and localStorage keep the seconds-per-year presets.
for (const speed of [1, 0.5, 0.22, 0.09]) {
  assert.equal(normalizeAtlasView({ speed }).speed, speed, `legacy preset ${speed} is kept`);
}
assert.equal(normalizeAtlasView({ speed: 0.02 }).speed, 0.02, '50 years/s is a valid stored speed');
assert.equal(normalizeAtlasView({ speed: 2 }).speed, 2, '0.5 years/s is a valid stored speed');
assert.equal(normalizeAtlasView({ speed: 60 }).speed, 60, 'an older slow speed is kept');
assert.equal(normalizeAtlasView({ speed: 0.01 }).speed, DEFAULT_ATLAS_VIEW.speed, 'an impossible speed falls back');
assert.equal(normalizeAtlasView({ speed: 'fast' }).speed, DEFAULT_ATLAS_VIEW.speed);

// --- typing a speed: empty, NaN and negative revert; otherwise clamp ----------
const last = 0.22;
assert.equal(commitAtlasSpeed('', last), last);
assert.equal(commitAtlasSpeed('   ', last), last);
assert.equal(commitAtlasSpeed('nope', last), last);
assert.equal(commitAtlasSpeed('NaN', last), last);
assert.equal(commitAtlasSpeed('-2', last), last);
assert.equal(commitAtlasSpeed('-0.5', last), last);
assert.equal(commitAtlasSpeed('0', last), secondsPerYearFromYears(ATLAS_SPEED_MIN_YPS), 'zero clamps up to the minimum');
assert.equal(commitAtlasSpeed('0.4', last), secondsPerYearFromYears(0.5));
assert.equal(commitAtlasSpeed('0.5', last), 2);
assert.equal(commitAtlasSpeed('4.5', last), last, 'leaving the default label keeps the stored 0.22 pace');
assert.equal(commitAtlasSpeed('4.5', 1), 1 / 4.5);
assert.equal(commitAtlasSpeed('12', last), 1 / 12);
assert.equal(commitAtlasSpeed('50', last), 0.02);
assert.equal(commitAtlasSpeed('80', last), 0.02);
assert.equal(commitAtlasSpeed('7.5', last), 1 / 7.5);

// --- typing a year on the timeline: invalid reverts, otherwise clamp ---------
assert.equal(commitAtlasYear('', 1922), 1922);
assert.equal(commitAtlasYear('  ', 1922), 1922);
assert.equal(commitAtlasYear('soon', 1922), 1922);
assert.equal(commitAtlasYear('19.5', 1922), 1922, 'a fractional year is not a year');
assert.equal(commitAtlasYear('1453', 1922), 1453);
assert.equal(commitAtlasYear('0', 1922), 0);
assert.equal(commitAtlasYear('0 AD', 1922), 0);
assert.equal(commitAtlasYear('-5', 1922), ATLAS_START);
assert.equal(commitAtlasYear('9999', 1922), ATLAS_END);
assert.equal(commitAtlasYear(String(ATLAS_END), 1400), ATLAS_END);
assert.equal(clampAtlasYear(ATLAS_START - 1), ATLAS_START);

// --- the timeline markup uses number boxes, not the old speed dropdown -------
assert.doesNotMatch(panels, /SPEEDS/, 'the preset speed list is gone');
assert.doesNotMatch(panels, /label="Speed"/, 'the speed dropdown is gone');
assert.match(panels, /aria-label="Playback speed in years per second"/);
assert.match(panels, /inputMode="decimal"/);
assert.match(panels, /years\/s/);
assert.match(panels, /min=\{ATLAS_SPEED_MIN_YPS\}/);
assert.match(panels, /max=\{ATLAS_SPEED_MAX_YPS\}/);
assert.match(panels, /step=\{ATLAS_SPEED_STEP\}/);
assert.match(panels, /aria-label="Year"/);
assert.match(panels, /inputMode="numeric"/);
assert.match(panels, /aria-label="Previous year"/);
assert.match(panels, /aria-label="Next year"/);

// Speed stays reachable on a 390px phone, and the year box can shrink with it.
assert.doesNotMatch(css, /\.atlas-timeline \.atlas-speed[^{]*\{[^}]*display:\s*none/);
assert.match(css, /\.atlas-year/);
assert.match(css, /@media \(max-width: 760px\)[\s\S]*\.atlas-speed/);

console.log('PASS atlas timeline year and speed number boxes');
