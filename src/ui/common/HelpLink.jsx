import { isOffline } from '../../router.js';

/**
 * The way from the workspace to the Support page. It opens a new tab so the map,
 * and any share link in the address bar, stay as they are. The offline file has
 * no Support page, so it shows no link.
 */
export function HelpLink({ className = '', children = 'Help' }) {
  if (isOffline) return null;
  return <a className={className} href="/support" target="_blank" rel="noreferrer">{children}</a>;
}
