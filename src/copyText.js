/**
 * Copy `text` exactly. Prefer the clipboard API, then a hidden textarea.
 * `env` is for tests; the browser uses navigator and document.
 */
export async function copyText(text, env = {}) {
  const value = text == null ? '' : String(text);
  const clipboard = env.clipboard === undefined ? globalThis.navigator?.clipboard : env.clipboard;
  const document = env.document === undefined ? globalThis.document : env.document;

  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(value);
      return true;
    } catch {
      // Saving a share link can outlast the gesture that allowed clipboard access.
    }
  }

  return fallbackCopy(value, document);
}

function fallbackCopy(value, document) {
  if (!document?.body?.appendChild || !document.createElement) return false;
  const field = document.createElement('textarea');
  field.value = value;
  field.setAttribute('readonly', '');
  field.setAttribute('aria-hidden', 'true');
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.left = '-9999px';
  document.body.appendChild(field);
  field.select?.();
  field.setSelectionRange?.(0, value.length);
  let copied = false;
  try { copied = document.execCommand?.('copy') === true; } catch { copied = false; }
  if (field.remove) field.remove();
  else document.body.removeChild?.(field);
  return copied;
}
