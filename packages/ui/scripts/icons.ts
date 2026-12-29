// Writes `src/icons.ts`, with every icon of Lucide as one string, and `LICENSE`, with the
// license of those drawings and of the fonts. The build runs it, and neither is in git:
// a new version of Lucide then needs no work by hand.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

type Values = Record<string, string>;
/** The shapes of one icon, each with its name in SVG and its attributes. */
export type Shapes = [tag: string, values: Values][];

const PACKAGE = join(import.meta.dirname, '..');
const FONTS = join(PACKAGE, 'looks/fonts');
const { resolve } = createRequire(import.meta.url);

export const lucide: Record<string, Shapes> = JSON.parse(
  readFileSync(resolve('lucide-static/icon-nodes.json'), 'utf8'),
);

/** `arrow-up-right` is `arrowUpRightIcon`. Without the end, `delete` would be no valid name. */
export const nameOf = (icon: string) =>
  `${icon.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase())}Icon`;

/** At most three decimals, and no zero before the point. */
const short = (value: number) => String(Number(value.toFixed(3))).replace(/^(-?)0\./, '$1.');

/** Two halves, because an arc cannot end where it starts. */
function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  const half = (width: number) => `a${short(rx)} ${short(ry)} 0 1 0 ${short(width)} 0`;
  return `M${short(cx - rx)} ${short(cy)}${half(2 * rx)}${half(-2 * rx)}z`;
}

function rect({ x = '0', y = '0', width, height, rx, ry }: Values): string {
  const [left, top, w, h] = [Number(x), Number(y), Number(width), Number(height)];
  if (rx && ry && rx !== ry) throw new Error(`A corner of ${rx} by ${ry} is not known here.`);
  const r = Math.min(Number(rx ?? ry ?? 0), w / 2, h / 2);
  if (r === 0) return `M${short(left)} ${short(top)}h${short(w)}v${short(h)}h${short(-w)}z`;
  const corner = (dx: number, dy: number) =>
    `a${short(r)} ${short(r)} 0 0 1 ${short(dx)} ${short(dy)}`;
  return [
    `M${short(left + r)} ${short(top)}`,
    `h${short(w - 2 * r)}${corner(r, r)}`,
    `v${short(h - 2 * r)}${corner(-r, r)}`,
    `h${short(2 * r - w)}${corner(-r, -r)}`,
    `v${short(2 * r - h)}${corner(r, -r)}z`,
  ].join('');
}

const FIRST_POINT =
  /^m\s*(-?(?:\d*\.\d+|\d+)(?:e-?\d+)?)[\s,]*(-?(?:\d*\.\d+|\d+)(?:e-?\d+)?)[\s,]*(?=([-\d.])?)/;

const toPath: Record<string, (values: Values) => string> = {
  // A small `m` counts from where the shape before it ended, so it becomes a large one. The
  // numbers right after its point are lines, which then have to say so.
  path: ({ d = '' }) =>
    d.trim().replace(FIRST_POINT, (_, x, y, more) => `M${x} ${y}${more === undefined ? '' : 'l'}`),
  line: ({ x1, y1, x2, y2 }) =>
    `M${short(Number(x1))} ${short(Number(y1))}L${short(Number(x2))} ${short(Number(y2))}`,
  circle: ({ cx, cy, r }) => ellipse(Number(cx), Number(cy), Number(r), Number(r)),
  ellipse: ({ cx, cy, rx, ry }) => ellipse(Number(cx), Number(cy), Number(rx), Number(ry)),
  polyline: ({ points = '' }) => `M${points.trim()}`,
  polygon: ({ points = '' }) => `M${points.trim()}z`,
  rect,
};

/** What each shape can have. The fill is left out, because the line covers a filled dot. */
const KNOWN: Record<string, string[]> = {
  path: ['d'],
  line: ['x1', 'y1', 'x2', 'y2'],
  circle: ['cx', 'cy', 'r', 'fill'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  polyline: ['points'],
  polygon: ['points'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
};

/** The shapes behind each other, as one path. */
export function joinShapes(shapes: Shapes): string {
  const paths = shapes.map(([tag, values]) => {
    const unknown = Object.keys(values).filter((name) => !KNOWN[tag]?.includes(name));
    const path = toPath[tag]?.(values);
    if (unknown.length > 0 || !path || !/^M\s*[-.\d]/.test(path) || /NaN|undefined/.test(path)) {
      throw new Error(`Cannot make a path of <${tag}> with ${JSON.stringify(values)}.`);
    }
    return path;
  });
  return paths.join('');
}

function writeIcons(): void {
  const icons = Object.entries(lucide).map(
    ([icon, shapes]) =>
      `export const ${nameOf(icon)}: IconPath = ${JSON.stringify(joinShapes(shapes))};`,
  );
  const { version } = JSON.parse(readFileSync(resolve('lucide-static/package.json'), 'utf8'));
  const code = `// The drawings of Lucide ${version}, which scripts/icons.ts writes. Their license is in LICENSE.

/** The path of a drawing of 24 by 24, made for a line and not for a fill. */
export type IconPath = \`M\${string}\`;

${icons.join('\n')}
`;
  writeFileSync(join(PACKAGE, 'src/icons.ts'), code);
}

function writeLicense(): void {
  const fonts = readdirSync(FONTS)
    .filter((file) => file.endsWith('-LICENSE.txt'))
    .map((file) => [`looks/fonts/${file.replace('-LICENSE.txt', '')}`, join(FONTS, file)]);
  const texts = [['dist/icons.js', resolve('lucide-static/LICENSE')], ...fonts].map(
    ([of = '', file = '']) =>
      `${'='.repeat(80)}\n${of}\n${'='.repeat(80)}\n\n${readFileSync(file, 'utf8').trim()}\n`,
  );
  const ours = `There is no license to use the code of @vyoh/ui itself. The licenses below are only for
the drawings of Lucide in dist/icons.js and for the fonts in looks/fonts.
`;
  writeFileSync(join(PACKAGE, 'LICENSE'), [ours, ...texts].join('\n'));
}

if (import.meta.main) {
  writeIcons();
  writeLicense();
}
