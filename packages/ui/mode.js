// Sets a choice for light or dark before anything is drawn. It goes in the head,
// above the styles, as a script that the page waits for. The choice is one cookie
// for every site under vyoh.gg. Without one, the page follows the system.
{
  const root = document.documentElement;
  const mode = document.cookie.match(/(?:^|; )vyoh-mode=(light|dark)(?:;|$)/)?.[1];
  if (mode) {
    // A look that has only one mode is on the page already, and wins.
    root.dataset.mode ??= mode;
    // Written again on every visit. Safari deletes it after seven days, and does
    // not say whether it counts from the last visit or from the day it was written.
    const everySite = /(^|\.)vyoh\.gg$/.test(location.hostname) ? '; domain=vyoh.gg' : '';
    const onlyHttps = location.protocol === 'https:' ? '; secure' : '';
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API answers after the page is drawn.
    document.cookie = `vyoh-mode=${mode}; path=/; max-age=31536000; samesite=lax${everySite}${onlyHttps}`;
  }
}
