/** Between a layer and its button, and between a layer and the edge of the window. */
const GAP = 6;
const EDGE = 8;
/** A layer gets at least this height, also where it then covers its button. */
const LOWEST = 160;

function place(layer: HTMLElement, button: Element): void {
  const { top, bottom, left, width } = button.getBoundingClientRect();
  const wide = layer.offsetWidth;
  // As high as it wants to be, also while it has less.
  const wanted = layer.scrollHeight + layer.offsetHeight - layer.clientHeight;
  const below = innerHeight - bottom - GAP - EDGE;
  const above = top - GAP - EDGE;
  const isBelow = wanted <= below || below >= above;
  const room = Math.min(innerHeight - 2 * EDGE, Math.max(isBelow ? below : above, LOWEST));
  const high = Math.min(wanted, room);
  const inside = (at: number, size: number, window: number) =>
    `${Math.max(EDGE, Math.min(at, window - size - EDGE))}px`;

  const { style } = layer;
  style.maxHeight = `${room}px`;
  style.top = inside(isBelow ? bottom + GAP : top - GAP - high, high, innerHeight);
  // Without the room that a scrollbar takes.
  style.left = inside(left + (width - wide) / 2, wide, document.documentElement.clientWidth);
}

/**
 * Puts an open layer below its button, or above it where there is more room, and keeps it
 * there and inside the window until the signal. Placing it with CSS alone is too new. A
 * closed layer listens to nothing, so a table can have one in each row.
 */
export function keepBeside(layer: HTMLElement, button: Element, signal: AbortSignal): void {
  if (signal.aborted) return;
  const again = () => place(layer, button);
  again();
  addEventListener('resize', again, { signal });
  addEventListener('scroll', again, { signal, capture: true });
  // In the next frame, because a size that changes in here is an error on the page.
  const size = new ResizeObserver(() => requestAnimationFrame(again));
  size.observe(layer);
  signal.addEventListener('abort', () => size.disconnect());
}
