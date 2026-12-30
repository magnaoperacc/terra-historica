// Credits are data, shared by live UI and every composed export frame.
export function creditLines(credits = []) {
  return [...new Set(credits.map(c => [
    c.attribution,
    [c.license, c.license_url && `(${c.license_url})`].filter(Boolean).join(' '),
    c.source_url
  ].filter(Boolean).join(' — ')).filter(Boolean))];
}

/** Wrap without truncation, including long source URLs. */
export function wrapCredits(ctx, credits, width) {
  const lines = [];
  for (const text of creditLines(credits)) {
    let line = '';
    for (const char of text) {
      if (line && ctx.measureText(line + char).width > width) { lines.push(line); line = ''; }
      line += char;
    }
    if (line) lines.push(line);
  }
  return lines;
}
