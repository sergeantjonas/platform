import { reloadAfterDeploy } from '@vyoh/server/page';
import { afterEach, expect, test, vi } from 'vitest';

// A stand-in for the browser. The page tests of a project use a real one.
function openTab(storage: () => unknown) {
  const reload = vi.fn();
  const window = Object.assign(new EventTarget(), { location: { reload } });
  vi.stubGlobal('window', window);
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: storage });
  reloadAfterDeploy();
  return { reload, missFile: () => window.dispatchEvent(new Event('vite:preloadError')) };
}

const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, 'sessionStorage');
  if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
});

test('a missing file reloads the page, once a minute at most', () => {
  vi.useFakeTimers();
  const kept = new Map<string, string>();
  const { reload, missFile } = openTab(() => ({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  }));

  missFile();
  missFile();
  expect(reload).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(60_000);
  missFile();
  expect(reload).toHaveBeenCalledTimes(2);
});

test('a browser that blocks storage does not reload, because it could go on forever', () => {
  const { reload, missFile } = openTab(() => {
    throw new Error('Storage is blocked.');
  });

  missFile();
  expect(reload).not.toHaveBeenCalled();
});
