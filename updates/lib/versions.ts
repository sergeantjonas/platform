// Compares versions as npm does. Without a library, because what decides about a
// merge will run beside a key.

export type Version = { text: string; numbers: number[]; test: string[] };

const NUMBER = '(0|[1-9]\\d{0,14})';
const VERSION = new RegExp(
  `^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?$`,
);

/** Gives nothing for all that is not one exact version. */
export function parseVersion(text: string): Version | undefined {
  const [, major, minor, patch, test] = VERSION.exec(text) ?? [];
  if (major === undefined) return undefined;
  return { text, numbers: [major, minor, patch].map(Number), test: test?.split('.') ?? [] };
}

/** Above zero when `a` is higher. */
export function compareVersions(a: Version, b: Version): number {
  for (const [index, number] of a.numbers.entries()) {
    const other = b.numbers[index] ?? 0;
    if (number !== other) return number - other;
  }
  // 1.0.0 is higher than its test versions, such as 1.0.0-rc.1.
  if (a.test.length === 0 || b.test.length === 0) return b.test.length - a.test.length;
  for (const [index, part] of a.test.entries()) {
    const other = b.test[index];
    if (other === undefined) return 1;
    const order = comparePart(part, other);
    if (order !== 0) return order;
  }
  return a.test.length - b.test.length;
}

function comparePart(a: string, b: string): number {
  const [aIsNumber, bIsNumber] = [a, b].map((part) => /^\d+$/.test(part));
  if (aIsNumber && bIsNumber) return Number(a) - Number(b);
  if (aIsNumber !== bIsNumber) return aIsNumber ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Below 1.0, a new middle number can break as much as a new major version. */
export function isLarge(from: Version, to: Version): boolean {
  const [major, minor] = from.numbers;
  if (major !== to.numbers[0]) return true;
  return major === 0 && minor !== to.numbers[1];
}
