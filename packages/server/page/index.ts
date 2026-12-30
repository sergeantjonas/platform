// For the page in the browser, which Vite bundles. The rest of this package is
// for Node, so this part is checked and built with settings of its own.

export { ask, type Issue, Refused, retry, UnexpectedAnswer, Unreachable } from './ask.ts';
export { onNewVersion } from './new-version.ts';
export { report, reportErrors } from './report.ts';

const KEY = 'reloaded-for-deploy';

/**
 * After a deploy, a tab that was already open asks for files that are gone. The
 * server answers 404, and a reload fetches the new page.
 */
export function reloadAfterDeploy(): void {
  window.addEventListener('vite:preloadError', () => {
    if (!reloadedJustNow()) window.location.reload();
  });
}

/**
 * Stops a loop when the file is still missing after the reload. Without storage
 * that cannot be known, so a browser that blocks it does not reload at all.
 */
function reloadedJustNow(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY)) < 60_000) return true;
    sessionStorage.setItem(KEY, String(Date.now()));
    return false;
  } catch {
    return true;
  }
}
