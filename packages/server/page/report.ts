import { Refused, Unreachable } from './ask.ts';

// The first errors say what is wrong. A page that goes on failing would repeat them.
let left = 5;
// Two boundaries of React can catch the same one, and so can a query and then React.
const told = new WeakSet<object>();

/**
 * Tells the project's own server about an error, which writes it in its log. For what
 * something else caught, such as React or a query: that never reaches the window.
 */
export function report(kind: string, error: unknown): void {
  // The server knows these already, or cannot be told.
  if (error instanceof Refused || error instanceof Unreachable) return;
  // Anything can be thrown.
  const thrown = Object(error);
  if (left <= 0 || told.has(thrown)) return;
  left -= 1;
  told.add(thrown);
  try {
    const { message = error, stack = '' } = thrown;
    const body = JSON.stringify({
      kind,
      message: String(message).slice(0, 500),
      stack: String(stack).slice(0, 1500),
      // Without what follows the path, which can hold a secret.
      page: location.pathname.slice(0, 200),
    });
    // Goes on when the tab closes.
    navigator.sendBeacon('/api/page-errors', new Blob([body], { type: 'application/json' }));
  } catch {
    // Telling about an error may never be one more.
  }
}

/** Tells the server about every error of the page that nothing caught. */
export function reportErrors(): void {
  window.addEventListener('error', ({ error }) => {
    // Without an error it is a script of another site, or a warning about sizes.
    if (error) report('error', error);
  });
  window.addEventListener('unhandledrejection', ({ reason }) => report('rejection', reason));
}
