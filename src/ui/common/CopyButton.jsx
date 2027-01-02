import { useEffect, useRef, useState } from 'react';
import { copyText } from '../../copyText.js';

export const COPIED_MS = 1500;

const ClipboardIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="8" y="3.5" width="10" height="13" rx="1.6" />
    <path d="M6.5 7.5H6A1.5 1.5 0 0 0 4.5 9v10A1.5 1.5 0 0 0 6 20.5h8A1.5 1.5 0 0 0 15.5 19v-.5" />
    <path d="M10 3.5h6v2.2h-6z" />
  </svg>
);

const CheckIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M5 12.5 9.5 17 19 7.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Clipboard control that copies `text` exactly and confirms for about 1.5s. */
export function CopyButton({ text, className = '' }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef(0);

  useEffect(() => () => clearTimeout(timer.current), []);

  const onCopy = async () => {
    const ok = await copyText(text);
    clearTimeout(timer.current);
    setFailed(!ok);
    setCopied(ok);
    timer.current = setTimeout(() => { setCopied(false); setFailed(false); }, COPIED_MS);
  };

  return (
    <>
      <button
        type="button"
        className={`copy-btn${copied ? ' copied' : ''}${className ? ` ${className}` : ''}`}
        aria-label="Copy"
        onClick={onCopy}
      >
        {copied ? CheckIcon : ClipboardIcon}
        {copied && <span className="copy-btn-label">Copied</span>}
      </button>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {copied ? 'Copied' : failed ? 'Could not copy' : ''}
      </span>
    </>
  );
}

/**
 * A block of text meant to be copied, with the copy control in the top-right.
 * `kind` is `pre` for examples, `code` for a URL or command, `inline` inside a sentence.
 */
export function CopyableBlock({ text, children, kind = 'pre', className = '' }) {
  const value = text ?? (typeof children === 'string' ? children : '');
  const Wrapper = kind === 'inline' ? 'span' : 'div';
  const Inner = kind === 'pre' ? 'pre' : 'code';
  return (
    <Wrapper className={`copyable-block copyable-block-${kind}${className ? ` ${className}` : ''}`}>
      <Inner>{children ?? text}</Inner>
      <CopyButton text={value} />
    </Wrapper>
  );
}
