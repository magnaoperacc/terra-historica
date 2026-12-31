import { formatAtlasYear } from '../atlas/model.js';
import { FILE_TYPES, imageSize, isImage, markBounds } from './report.js';

// A report as a Word document, written by hand: a .docx is a zip of a few XML
// files, and pictures are compressed already, so nothing here needs a library.

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** `[[path, bytes or text], …]` as an uncompressed zip. */
export function zip(entries) {
  const encoder = new TextEncoder(), parts = [], directory = [];
  let offset = 0;
  const record = (size, fill) => { const bytes = new Uint8Array(size), view = new DataView(bytes.buffer); fill(view); return bytes; };
  for (const [path, content] of entries) {
    const name = encoder.encode(path), data = typeof content === 'string' ? encoder.encode(content) : content, crc = crc32(data);
    // Shared by both headers: version, UTF-8 names, no compression, 1 Jan 1980, checksum, sizes.
    const common = (view, at) => {
      view.setUint16(at, 20, true); view.setUint16(at + 2, 0x0800, true); view.setUint16(at + 8, 0x21, true);
      view.setUint32(at + 10, crc, true); view.setUint32(at + 14, data.length, true); view.setUint32(at + 18, data.length, true); view.setUint16(at + 22, name.length, true);
    };
    const start = offset;
    parts.push(record(30, view => { view.setUint32(0, 0x04034b50, true); common(view, 4); }), name, data);
    directory.push(record(46, view => { view.setUint32(0, 0x02014b50, true); view.setUint16(4, 20, true); common(view, 6); view.setUint32(42, start, true); }), name);
    offset += 30 + name.length + data.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = record(22, view => {
    view.setUint32(0, 0x06054b50, true); view.setUint16(8, entries.length, true); view.setUint16(10, entries.length, true);
    view.setUint32(12, size, true); view.setUint32(16, offset, true);
  });
  const all = [...parts, ...directory, end], out = new Uint8Array(offset + size + 22);
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
}

const escape = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const run = (value, style = '') => `<w:r>${style && `<w:rPr>${style}</w:rPr>`}${String(value).split('\n').map(line => `<w:t xml:space="preserve">${escape(line)}</w:t>`).join('<w:br/>')}</w:r>`;
const paragraph = (content, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${content}</w:p>`;
const heading = value => paragraph(run(value), 'Heading1');
const fact = (label, value) => paragraph(run(`${label}: `, '<w:b/>') + run(value));

const EMU = 914400, WIDTH = 6.5 * EMU, HEIGHT = 7.5 * EMU; // The page inside its margins, leaving room for a heading.
function picture(id, name, [width, height]) {
  const scale = Math.min(WIDTH / width, HEIGHT / height), cx = Math.round(width * scale), cy = Math.round(height * scale);
  return paragraph(`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${name}" descr="${name}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImage${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`);
}

/** The part of a report that says where to look, for whoever or whatever makes the correction. */
export function reportDetails(report, reference) {
  return {
    atlas_id: report.polity.id, polity: report.polity.name, year_shown: report.year, from: report.from, to: report.to,
    circled_lng_lat: report.marks, circled_bounds_west_south_east_north: markBounds(report.marks),
    source: report.source || null, reference_file: reference ? { name: reference.name, type: reference.type } : null
  };
}

/** JSON with one line for each field, so that a long list of points stays short on the page. */
const detailLines = details => `{\n${Object.entries(details).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n')}\n}`;

/**
 * The report as the bytes of a .docx.
 * `picture` is the captured map and `reference` the better one, as `{ name, type, bytes }`.
 * A contributor's email address is left out, because this file gets passed on.
 */
export function reportDocument(report, { picture: map, reference = null }) {
  const files = [[map, 'Captured map'], [reference, 'Reference map']].filter(([file]) => file && isImage(file.type));
  const image = file => { const i = files.findIndex(entry => entry[0] === file); return i < 0 ? '' : picture(i + 1, files[i][1], imageSize(file.bytes)); };
  const years = report.from === report.to ? formatAtlasYear(report.from) : `${formatAtlasYear(report.from)} to ${report.to}`;
  const bounds = markBounds(report.marks);
  const body = [
    paragraph(run(`Border report: ${report.polity.name}`), 'Title'),
    fact('State or territory', report.polity.name),
    fact('Year shown', formatAtlasYear(report.year)), fact('Years affected', years),
    ...(report.contributor.name ? [fact('Reported by', report.contributor.name)] : []),
    heading('What is wrong'), paragraph(run(report.problem)),
    heading('The border in question'),
    ...(bounds ? [paragraph(run(`Circled in red: longitude ${bounds[0]} to ${bounds[2]}, latitude ${bounds[1]} to ${bounds[3]}.`))] : []),
    image(map),
    heading('Reference map'),
    paragraph(run(report.source ? `Source: ${report.source}` : 'No source was given.')),
    reference ? image(reference) || paragraph(run(`The reference is a separate file: ${reference.name} (${FILE_TYPES[reference.type].label}).`)) : paragraph(run('No file was attached.')),
    heading('Details for making the correction'),
    paragraph(run(detailLines(reportDetails(report, reference)), '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="16"/>'))
  ].join('');
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', office = 'http://schemas.openxmlformats.org/officeDocument/2006';
  const style = (id, name, size, before) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  return zip([
    ['[Content_Types].xml', `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${office}/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${xml}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${office}/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    ['word/_rels/document.xml.rels', `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="${office}/relationships/styles" Target="styles.xml"/>${files.map(([file], i) => `<Relationship Id="rIdImage${i + 1}" Type="${office}/relationships/image" Target="media/image${i + 1}.${file.type}"/>`).join('')}</Relationships>`],
    ['word/styles.xml', `${xml}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${style('Title', 'Title', 40, 0)}${style('Heading1', 'heading 1', 28, 280)}</w:styles>`],
    ...files.map(([file], i) => [`word/media/image${i + 1}.${file.type}`, file.bytes])
  ]);
}
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
