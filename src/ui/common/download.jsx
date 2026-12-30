// --- small helpers -----------------------------------------------------------

export function download(filename, dataUrlOrText, mime = 'text/plain') {
  const a = document.createElement('a');
  a.href = dataUrlOrText.startsWith('data:') ? dataUrlOrText
    : URL.createObjectURL(new Blob([dataUrlOrText], { type: mime }));
  a.download = filename;
  a.click();
  if (!dataUrlOrText.startsWith('data:')) setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Hand the browser a Blob (GIF bytes) under a filename. */
export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
