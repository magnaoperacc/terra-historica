// What a border report must hold, and the document made from one.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reportDetails, reportDocument } from '../src/contribute/docx.js';
import { ReportError, fileType, imageSize, markBounds, needsEvidence, normalizeReport, reportFileName } from '../src/contribute/report.js';

const bytes = (...parts) => Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? [...Buffer.from(part)] : part)));
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const good = { polity: { id: 'ottoman', name: 'Ottoman Empire' }, year: 1400, from: '1390', to: 1402, problem: 'Too far east', source: 'Atlas, p. 4', marks: [[[30, 40], [31.12345, 41]]] };
const fails = (change, pattern) => assert.throws(() => normalizeReport({ ...good, ...change }), (error) => error instanceof ReportError && pattern.test(error.message));

{
  const report = normalizeReport({ ...good, extra: 1 });
  assert.equal(report.from, 1390); assert.equal(report.extra, undefined); assert.deepEqual(report.marks, [[[30, 40], [31.123, 41]]]);
  assert.equal(normalizeReport({ ...good, year: 0, from: 0, to: 0 }).year, 0, '0 AD is a year');
  assert.equal(normalizeReport({ ...good, marks: [[[200, 0], ['x', 1], [1, 2]], 'no', []] }).marks.length, 1);
  fails({ year: null }, /Capture/); fails({ polity: {} }, /which state/); fails({ from: '' }, /years/); fails({ to: 3000 }, /years/); fails({ from: 1500 }, /after/);
  fails({ problem: '  ' }, /what is wrong/); fails({ contributor: { email: 'me' } }, /email/);
  assert.throws(() => normalizeReport(null), ReportError);
  assert.throws(() => needsEvidence({ source: '' }, false), ReportError); needsEvidence({ source: 'x' }, false); needsEvidence({ source: '' }, true);
  console.log('PASS a report says which border, when, and what is wrong');
}
{
  assert.equal(fileType(png), 'png'); assert.deepEqual(imageSize(png), [1, 1]);
  const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 20, 0, 30, 1, 0, 0, 0]);
  assert.equal(fileType(jpeg), 'jpg'); assert.deepEqual(imageSize(jpeg), [30, 20]);
  assert.equal(fileType(bytes('%PDF-1.7')), 'pdf'); assert.equal(fileType(bytes('{"type":"Feature"}')), 'geojson');
  for (const other of ['{"type":"nonsense"}', '<svg onload="x()"/>', '<html>', '', 'null']) assert.equal(fileType(bytes(other)), null, other);
  assert.equal(fileType(png.slice(0, 12)), null, 'a cut-off picture');
  console.log('PASS files are known by their contents');
}
{
  assert.equal(markBounds([]), null);
  assert.deepEqual(markBounds([[[10, 5], [12, 7]], [[11, -1]]]), [10, -1, 12, 7]);
  assert.deepEqual(markBounds([[[179, 60], [-178, 66]]]), [179, 60, -178, 66], 'a border across 180° is not the whole world');
  assert.equal(reportFileName({ polity: { name: 'Qing Dynasty / 大清' }, year: 1700 }), 'border-report-qing-dynasty-大清-1700');
  assert.equal(reportFileName({ polity: { name: '???' }, year: 5 }), 'border-report-border-5');
  console.log('PASS the marks and the file name');
}
{
  const report = normalizeReport({ ...good, polity: { id: 'q', name: 'Qīng <大清> & "co"' }, problem: 'First line\nSecond \u0001line', contributor: { name: 'Ana', email: 'ana@example.org' } });
  const file = join(mkdtempSync(join(tmpdir(), 'report-')), 'report.docx');
  writeFileSync(file, reportDocument(report, { picture: { name: 'map.png', type: 'png', bytes: png }, reference: { name: 'scan.png', type: 'png', bytes: png } }));
  const read = execFileSync('python3', ['-I', '-c', `
import sys, zipfile, xml.dom.minidom as x
z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
for n in z.namelist():
    if n.endswith(('.xml', '.rels')): x.parseString(z.read(n))
assert len([n for n in z.namelist() if n.startswith('word/media/')]) == 2
sys.stdout.buffer.write(z.read('word/document.xml'))`, file]).toString();
  assert(read.includes('Qīng &lt;大清&gt; &amp; &quot;co&quot;')); assert(read.includes('First line</w:t><w:br/>'));
  assert(!read.includes('ana@example.org'), 'the address stays out of a file that is passed on'); assert(read.includes('Ana'));
  const details = read.slice(read.indexOf('{</w:t>')).replace(/<w:br\/>/g, '\n').replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  assert.deepEqual(JSON.parse(details), reportDetails(report, { name: 'scan.png', type: 'png' }), 'the details can be read back');
  const pdf = new TextDecoder().decode(reportDocument(report, { picture: { name: 'map.png', type: 'png', bytes: png }, reference: { name: 'old map.pdf', type: 'pdf', bytes: bytes('%PDF-') } }));
  assert(pdf.includes('separate file: old map.pdf')); assert(!pdf.includes('image2'));
  assert.deepEqual(reportDetails(report, null).circled_bounds_west_south_east_north, [30, 40, 31.123, 41]);
  console.log('PASS the document opens and says it all');
}
