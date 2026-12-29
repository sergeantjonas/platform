import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  type Block,
  type CssNode,
  type Declaration,
  type FunctionNode,
  generate,
  parse,
  type StyleSheet,
} from 'css-tree';

// Takes over the look of a project for the sign-in page. A rule that can select a
// part of that page could read the name that someone types, hide an error or add
// text. So this reads the look with a CSS parser, takes over only what is on a list,
// and writes a new file from what it understood. Everything else stops it.

/** What is wrong with a look, in a sentence for whoever copies it. */
export class Refused extends Error {}

type Kind =
  | 'solid'
  | 'colour'
  | 'ground'
  | 'fonts'
  | { from: number; to: number; unit: 'rem' | 'weight' }
  | 'left out';
const rem = (from: number, to: number): Kind => ({ from, to, unit: 'rem' });
const WEIGHT: Kind = { from: 300, to: 900, unit: 'weight' };

/** The 15 values that every look gives. */
const NEEDED: Record<string, Kind> = {
  background: 'solid',
  card: 'colour',
  popover: 'colour',
  foreground: 'solid',
  'muted-foreground': 'solid',
  border: 'colour',
  input: 'solid',
  primary: 'solid',
  'primary-foreground': 'solid',
  ring: 'solid',
  destructive: 'solid',
  warning: 'solid',
  success: 'solid',
  'font-sans': 'fonts',
  radius: rem(0, 2),
};
/** The others. A name that is not here is refused, also one that is new in `tokens.css`. */
const TOKENS: Record<string, Kind> = {
  ...NEEDED,
  brand: 'solid',
  'primary-hover': 'solid',
  'primary-press': 'solid',
  'checkbox-edge': 'solid',
  hover: 'colour',
  'destructive-hover': 'colour',
  ground: 'ground',
  'font-heading': 'fonts',
  'weight-heading': WEIGHT,
  'weight-control': WEIGHT,
  control: rem(1.75, 3.5),
  'radius-control': rem(0, 7),
  'text-control': rem(0.75, 1.25),
  // Nothing on the sign-in page uses these.
  ...Object.fromEntries(
    [
      ...['card-foreground', 'popover-foreground', 'secondary', 'scrim', 'shadow-overlay', 'glass'],
      ...['font-figures', 'font-label', 'label-size', 'label-weight', 'label-case'],
      ...['label-tracking', 'tooltip', 'tooltip-foreground', 'chart-1', 'chart-2'],
      'icon-line',
      // Movement could carry a button off the page.
      ...['duration', 'ease', 'enter', 'press'],
    ].map((name) => [name, 'left out' as const]),
  ),
};
export const KNOWN_TOKENS = Object.keys(TOKENS);

/** A font of a system can be one of symbols, so only these words may name one. */
const GENERIC = new Set([
  ...['sans-serif', 'serif', 'monospace', 'system-ui'],
  ...['ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded'],
]);
const GRADIENTS = new Set(['linear-gradient', 'radial-gradient', 'conic-gradient']);
/** What each function takes: a share, or an angle for the hue. */
const COLOURS: Record<string, string> = {
  ...{ oklch: 'share share hue', lch: 'share share hue' },
  ...{ oklab: 'share share share', lab: 'share share share', rgb: 'share share share' },
  ...{ hsl: 'hue share share', hwb: 'hue share share' },
};
const SPACES = new Set(['oklab', 'oklch', 'srgb', 'lab', 'lch', 'hsl', 'hwb']);
const PLACES = new Set([
  ...['to', 'at', 'from', 'top', 'right', 'bottom', 'left', 'center', 'circle', 'ellipse'],
  ...['closest-side', 'closest-corner', 'farthest-side', 'farthest-corner'],
]);
const LENGTHS = new Set(['px', 'rem', 'em', '%', 'vw', 'vh', 'svh', 'deg', 'turn']);
const MOST_FONTS = 60_000;

/** A font of a package that this folder installs, with one version, from its package.json. */
type Font = { family: string; weight: string; file: string };
export type Project = {
  /** As in its project file. Keycloak knows it as `project-<name>`. */
  name: string;
  /** What people call it. It stands above the form. */
  title: string;
};
export type Copy = { css: string; fonts: string[]; leftOut: string[] };

/** Reads the look of a project, and returns the file for `keycloak/looks`. Throws a `Refused`. */
export function copyLook(source: string, project: Project): Copy {
  const { name } = project;
  // The same letters can be written in more than one way.
  const title = project.title.normalize('NFKC');
  // The rule of the project file, `packages/platform/src/lib/project-file.ts`.
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 60)
    throw new Refused(`\`${name}\` cannot be the name of a project.`);
  // Only Latin letters, because others can look like nothing, or like another name.
  if (
    !/^[\p{Script=Latin}\d](?:[\p{Script=Latin}\d .,&'-]{0,38}[\p{Script=Latin}\d])?$/u.test(title)
  )
    throw new Refused(`\`${title}\` cannot be a title: at most 40 letters, figures and . , & ' -`);

  const declared = declarations(source);
  const missing = Object.keys(NEEDED).filter((token) => !declared.has(token));
  if (missing.length > 0) throw new Refused(`The look gives no value for ${list(missing)}.`);

  const fonts = new Map<string, Font>();
  const copied = new Map<string, string>();
  const leftOut: string[] = [];
  for (const [token, { value }] of declared) {
    if (token === 'only-mode' || token === 'only-mode-because') continue;
    const kind = Object.hasOwn(TOKENS, token) ? TOKENS[token] : undefined;
    if (kind === undefined) throw new Refused(`\`--${token}\` is not one of our tokens.`);
    if (kind === 'left out') leftOut.push(token);
    else copied.set(token, new Value(token, value, name, fonts).read(kind));
  }
  checkReferences(copied);

  const used = [...fonts.values()];
  const size = used.reduce((sum, { file }) => sum + readFileSync(file).length, 0);
  if (size > MOST_FONTS) {
    throw new Refused(
      `The fonts of the look are ${Math.round(size / 1_000)} kB, and at most ${MOST_FONTS / 1_000} may be.`,
    );
  }
  const css = [
    `/* A copy of the look of ${name}, made by copyLook in keycloak/scripts/lib/look.ts. */`,
    ...used.map((font) => fontFace(name, font)),
    `:root[data-look="project-${name}"] {`,
    `  --project-title: "${title}";`,
    ...[...onlyMode(declared), ...copied].map(([token, value]) => `  --${token}: ${value};`),
    '}\n',
  ];
  return { css: css.join('\n'), fonts: used.map(({ file }) => file), leftOut };
}

/** Writes a copied look to a folder such as `keycloak/looks`, with its fonts and their licences. */
export function writeLook(folder: string, source: string, project: Project): Copy {
  const copy = copyLook(source, project);
  mkdirSync(join(folder, 'fonts'), { recursive: true });
  for (const font of copy.fonts) {
    const [name, licence] = [basename(font), join(dirname(font), '../LICENSE')];
    copyFileSync(font, join(folder, 'fonts', name));
    copyFileSync(licence, join(folder, 'fonts', name.replace(/-latin-.*$/, '-LICENSE.txt')));
  }
  writeFileSync(join(folder, `${project.name}.css`), copy.css);
  return copy;
}

/**
 * Copies a copy again. That gives the same file, unless it has something that this
 * would not write, or a font that is no longer the one that we have.
 */
export function copyAgain(css: string, name: string): Copy {
  const title = /--project-title: "([^"]*)";\n/.exec(css);
  const source = css
    .replace(/@font-face \{[^}]*\}\n/g, '')
    .replace(title?.[0] ?? '', '')
    .replace(`:root[data-look="project-${name}"]`, ':root')
    .replace(/^ {2}--font-.*$/gm, (line) => line.replaceAll(`"${name} `, '"'));
  return copyLook(source, { name, title: title?.[1] ?? '' });
}

const fontFace = (project: string, { family, weight, file }: Font) => `@font-face {
  font-family: "${project} ${family}";
  font-weight: ${weight};
  font-display: swap;
  src: url("fonts/${basename(file)}") format("woff2");
}`;

/** Tokens that lead back to themselves have no value in the browser. */
function checkReferences(copied: Map<string, string>): void {
  const shared = sharedValues();
  const done = new Set<string>();
  const follow = (token: string, from: string[]): void => {
    if (from.includes(token))
      throw new Refused(`\`--${token}\` refers to itself, by way of ${list(from)}.`);
    if (done.has(token)) return;
    const value = copied.get(token) ?? shared.get(token) ?? '';
    for (const [, other = ''] of value.matchAll(/var\(--([\w-]+)\)/g))
      follow(other, [...from, token]);
    done.add(token);
  };
  for (const token of copied.keys()) follow(token, []);
}

/** What a token has when a look does not give it, which refers to others in turn. */
function sharedValues(): Map<string, string> {
  const css = readFileSync(join(import.meta.dirname, '../../../packages/ui/tokens.css'), 'utf8');
  const lines = css.matchAll(/^\s*--([\w-]+):\s*([^;]*);/gm);
  return new Map([...lines].map(([, name = '', value = '']) => [name, value]));
}

/** The tokens that the look declares, after everything around them was found to be plain. */
function declarations(source: string): Map<string, Declaration> {
  if (source.length > 20_000) throw new Refused('The look is longer than any look has to be.');
  // An escape can spell each of the words that are looked for below.
  if (source.includes('\\')) throw new Refused('There is a backslash in the look.');
  // What is left open at the end of the file would take this rule in.
  const END = ':root{}';
  let sheet: StyleSheet;
  try {
    sheet = parse(`${source}\n${END}`, {
      parseCustomProperty: true,
      onParseError(error) {
        throw error;
      },
    }) as StyleSheet;
  } catch (error) {
    throw new Refused(`The look is not CSS that a browser reads: ${(error as Error).message}`);
  }

  const nodes = sheet.children.toArray();
  const last = nodes.pop();
  if (!last || generate(last) !== END)
    throw new Refused('Something is still open at the end of the look.');

  const found = new Map<string, Declaration>();
  for (const node of nodes) {
    if (node.type === 'Comment' || node.type === 'WhiteSpace') continue;
    if (node.type === 'Atrule' && node.name === 'font-face' && node.block) {
      checkFontFace(node.block);
      continue;
    }
    if (node.type !== 'Rule' || generate(node.prelude) !== ':root')
      throw new Refused(`There is something else than \`:root\` in the look: ${start(node)}`);
    for (const line of plain(node.block)) {
      if (!line.property.startsWith('--'))
        throw new Refused(`\`${line.property}\` is not one of our tokens.`);
      const token = line.property.slice(2);
      if (found.has(token)) throw new Refused(`\`--${token}\` is there twice.`);
      found.set(token, line);
    }
  }
  return found;
}

function plain(block: Block): Declaration[] {
  return block.children
    .toArray()
    .filter(({ type }) => type !== 'Comment' && type !== 'WhiteSpace')
    .map((node) => {
      if (node.type !== 'Declaration') throw new Refused(`This is not a value: ${start(node)}`);
      if (node.important) throw new Refused(`\`${node.property}\` is \`!important\`.`);
      return node;
    });
}

/**
 * A look may have the rule for its fonts in the same file. Nothing of it is taken
 * over: the font comes from our own package, by its name. It is still refused when it
 * loads from another site, because whoever copies the look has to know.
 */
function checkFontFace(block: Block): void {
  for (const { property, value } of plain(block)) {
    if (property !== 'src') {
      if (['font-family', 'font-weight', 'font-style', 'font-display'].includes(property)) continue;
      throw new Refused(`A font has \`${property}\`, which a look does not need.`);
    }
    const nodes = value.type === 'Value' ? value.children.toArray() : [];
    const [url, format, ...others] = nodes;
    const known =
      url?.type === 'Url' &&
      /^(?:\.{0,2}\/)*(?:[\w@-][\w.@-]*\/)*[\w-]+\.woff2$/.test(url.value) &&
      !url.value.startsWith('/') &&
      !url.value.includes('//') &&
      (format === undefined || (format.type === 'Function' && format.name === 'format')) &&
      others.length === 0;
    if (!known) throw new Refused(`A font comes from elsewhere: ${start(value)}`);
  }
}

/** One value, which is written again from the parts that are known. */
class Value {
  readonly #token: string;
  readonly #value: Declaration['value'];
  readonly #project: string;
  readonly #fonts: Map<string, Font>;

  constructor(
    token: string,
    value: Declaration['value'],
    project: string,
    fonts: Map<string, Font>,
  ) {
    this.#token = token;
    this.#value = value;
    this.#project = project;
    this.#fonts = fonts;
  }

  read(kind: Exclude<Kind, 'left out'>): string {
    const nodes = this.#value.type === 'Value' ? withoutSpace(this.#value) : [];
    if (kind === 'fonts') return this.#fontList(nodes);
    if (kind === 'ground') return this.#ground(nodes);
    const [node, ...others] = nodes;
    if (!node || others.length > 0) throw this.#refuse(this.#value);
    if (typeof kind === 'object') return this.#size(node, kind);
    return this.#colour(node, kind === 'solid', true);
  }

  #refuse(node: CssNode, why = 'which is not on the list of what may be there'): Refused {
    return new Refused(`\`--${this.#token}\` has \`${start(node)}\`, ${why}.`);
  }

  #size(node: CssNode, { from, to, unit }: Exclude<Kind, string>): string {
    const inRem = { rem: 1, px: 1 / 16 };
    let size: number | undefined;
    if (node.type === 'Number') {
      if (unit === 'weight' || Number(node.value) === 0) size = Number(node.value);
    } else if (node.type === 'Dimension' && unit === 'rem' && Object.hasOwn(inRem, node.unit)) {
      size = Number(node.value) * inRem[node.unit as keyof typeof inRem];
    }
    if (size === undefined || !(size >= from && size <= to)) {
      const between = unit === 'rem' ? `${from}rem and ${to}rem` : `${from} and ${to}`;
      throw this.#refuse(node, `which is not between ${between}`);
    }
    return generate(node);
  }

  /** Text and edges are `solid`: one that is see-through can be a way to hide something. */
  #colour(node: CssNode, solid: boolean, outside = false): string {
    if (node.type === 'Hash') {
      const lengths = solid ? [3, 6] : [3, 4, 6, 8];
      if (/^[0-9a-f]+$/i.test(node.value) && lengths.includes(node.value.length))
        return `#${node.value}`;
    }
    if (node.type === 'Identifier') {
      if (['white', 'black', ...(solid ? [] : ['transparent'])].includes(node.name))
        return node.name;
    }
    if (node.type !== 'Function') throw this.#refuse(node);

    const nodes = withoutSpace(node);
    if (node.name === 'var') return this.#reference(node, solid);
    if (node.name === 'light-dark' && outside) {
      const both = split(nodes).map((side) => this.#one(node, side, solid));
      if (both.length === 2) return `light-dark(${both.join(', ')})`;
    }
    if (node.name === 'color-mix') {
      const [space, ...colours] = split(nodes);
      const amounts = colours.flatMap((side) => side.filter(({ type }) => type === 'Percentage'));
      // Two amounts below 100% together make a colour that is see-through.
      if (colours.length === 2 && amounts.length <= 1 && space?.length === 2) {
        const [word, name] = space.map((part) => (part.type === 'Identifier' ? part.name : ''));
        if (word !== 'in' || !SPACES.has(name ?? '')) throw this.#refuse(node);
        const [amount] = amounts;
        if (amount?.type === 'Percentage' && !(+amount.value >= 0 && +amount.value <= 100))
          throw this.#refuse(node);
        const mixed = colours.map((side) => {
          const colour = side.filter(({ type }) => type !== 'Percentage');
          const amount = side
            .filter(({ type }) => type === 'Percentage')
            .map((part) => generate(part));
          return [this.#one(node, colour, solid), ...amount].join(' ');
        });
        return `color-mix(in ${name}, ${mixed.join(', ')})`;
      }
    }
    if (Object.hasOwn(COLOURS, node.name)) return this.#parts(node, nodes, solid);
    throw this.#refuse(node);
  }

  /** Such as `oklch(0.5 0.2 27 / 0.5)`, or `rgb(1, 2, 3)` as it was written before. */
  #parts(node: FunctionNode, nodes: CssNode[], solid: boolean): string {
    const is = (part: CssNode | undefined, sign: string) =>
      part?.type === 'Operator' && part.value === sign;
    const slash = nodes.findIndex((part) => is(part, '/'));
    const alpha = slash === -1 ? [] : nodes.slice(slash + 1);
    const before = slash === -1 ? nodes : nodes.slice(0, slash);
    const old = node.name === 'rgb' || node.name === 'hsl';
    const commas =
      old && slash === -1 && before.length === 5 && [1, 3].every((at) => is(before[at], ','));
    const parts = commas ? before.filter((part) => !is(part, ',')) : before;
    const kinds = COLOURS[node.name]?.split(' ') ?? [];

    const fits = (part: CssNode, kind = 'share') =>
      part.type === 'Number' ||
      (kind === 'share' && part.type === 'Percentage') ||
      (kind === 'hue' && part.type === 'Dimension' && ['deg', 'turn'].includes(part.unit));
    const known =
      parts.length === 3 &&
      parts.every((part, index) => fits(part, kinds[index])) &&
      (!commas || fitsWithCommas(node.name, parts)) &&
      (slash === -1 || (!solid && alpha.length === 1 && alpha.every((part) => fits(part))));
    if (!known) throw this.#refuse(node);
    const text = parts.map((part) => generate(part)).join(commas ? ', ' : ' ');
    return `${node.name}(${[text, ...alpha.map((part) => generate(part))].join(' / ')})`;
  }

  #one(node: CssNode, side: CssNode[], solid: boolean): string {
    const [colour, ...others] = side;
    if (!colour || others.length > 0) throw this.#refuse(node);
    return this.#colour(colour, solid);
  }

  /** Another token, of a kind that may stand here. */
  #reference(node: FunctionNode, solid: boolean): string {
    const [name, ...others] = withoutSpace(node);
    const token = name?.type === 'Identifier' ? (/^--(.*)$/.exec(name.name)?.[1] ?? '') : '';
    const kind = Object.hasOwn(TOKENS, token) ? TOKENS[token] : undefined;
    if (others.length > 0 || !(kind === 'solid' || (kind === 'colour' && !solid)))
      throw this.#refuse(node);
    return `var(--${token})`;
  }

  #ground(nodes: CssNode[]): string {
    const [first] = nodes;
    if (nodes.length === 1 && first?.type === 'Identifier' && first.name === 'none') return 'none';
    const layers = split(nodes).map(([layer, ...others]) => {
      const known = layer?.type === 'Function' && GRADIENTS.has(layer.name);
      if (!known || others.length > 0) throw this.#refuse(this.#value);
      return `${layer.name}(${this.#stops(layer)})`;
    });
    if (layers.length > 8) throw this.#refuse(this.#value, 'which has more than 8 layers');
    return layers.join(', ');
  }

  #stops(gradient: FunctionNode): string {
    const part = (node: CssNode) => {
      if (node.type === 'Identifier' && isPlace(node)) return node.name;
      if (node.type === 'Number' && Number(node.value) === 0) return '0';
      if (node.type === 'Percentage') return `${node.value}%`;
      if (node.type === 'Dimension' && LENGTHS.has(node.unit)) return generate(node);
      return this.#colour(node, false, true);
    };
    const stops = split(withoutSpace(gradient));
    const isColour = (node: CssNode) =>
      ['Hash', 'Function', 'Identifier'].includes(node.type) && !isPlace(node);
    const colours = stops.map((stop) => stop.filter(isColour).length);
    // A browser drops the whole ground for one of these.
    if (stops.some((stop) => stop.length === 0) || Math.max(...colours) > 1)
      throw this.#refuse(gradient, 'which has an empty place, or two colours at one');
    if (colours.filter((count) => count === 1).length < 2)
      throw this.#refuse(gradient, 'which has fewer than two colours');
    return stops.map((stop) => stop.map(part).join(' ')).join(', ');
  }

  #fontList(nodes: CssNode[]): string {
    const names = split(nodes).map(([name, ...others]) => {
      if (!name || others.length > 0)
        throw this.#refuse(this.#value, 'where a font has no quotes around its name');
      if (name.type === 'Identifier' && GENERIC.has(name.name)) return name.name;
      if (name.type !== 'String') {
        if (name.type === 'Function' && generate(name) === 'var(--font-sans)')
          if (this.#token !== 'font-sans') return 'var(--font-sans)';
        throw this.#refuse(name, 'which is a font of a system, or has no quotes');
      }
      const font = ourFonts().get(name.value.replace(/ Variable$/, ''));
      if (!font)
        throw this.#refuse(name, 'which is not one of the fonts in the package.json of keycloak');
      this.#fonts.set(font.family, font);
      return `"${this.#project} ${font.family}"`;
    });
    const last = names.at(-1) ?? '';
    if (!GENERIC.has(last) && !last.startsWith('var('))
      throw this.#refuse(this.#value, 'which does not end with a word such as `sans-serif`');
    return names.join(', ');
  }
}

/** Only the mode itself has a meaning for the page. The check of a look asks for the reason. */
function onlyMode(declared: Map<string, Declaration>): [string, string][] {
  const [mode, because] = ['only-mode', 'only-mode-because'].map((token) => {
    const value = declared.get(token)?.value;
    return value?.type === 'Value' ? withoutSpace(value) : [];
  });
  if (!declared.has('only-mode') && !declared.has('only-mode-because')) return [];
  const [word] = mode ?? [];
  const [reason] = because ?? [];
  if (mode?.length !== 1 || word?.type !== 'Identifier' || !/^(light|dark)$/.test(word.name))
    throw new Refused('`--only-mode` is not `light` or `dark`.');
  if (because?.length !== 1 || reason?.type !== 'String')
    throw new Refused('`--only-mode-because` gives no reason between quotes.');
  // No bracket either: the build looks for `light-dark(`.
  if (!/^[\p{L}\p{N} .,:!?-]{10,200}$/u.test(reason.value))
    throw new Refused('`--only-mode-because` is not a plain sentence.');
  return [
    ['only-mode', word.name],
    ['only-mode-because', `"${reason.value}"`],
  ];
}

let found: Map<string, Font> | undefined;

/** The fonts of Fontsource that this folder installs, by family. */
function ourFonts(): Map<string, Font> {
  if (found) return found;
  found = new Map();
  const folder = join(import.meta.dirname, '../../node_modules/@fontsource-variable');
  for (const id of readdirSync(folder)) {
    const css = readFileSync(join(folder, id, 'index.css'), 'utf8');
    const family = /font-family: '(.+?)(?: Variable)?';/.exec(css)?.[1];
    const weight = /font-weight: (\d+ \d+);/.exec(css)?.[1];
    if (!family || !weight) throw new Error(`The package of the font ${id} is not as before.`);
    const file = join(folder, id, `files/${id}-latin-wght-normal.woff2`);
    found.set(family, { family, weight, file });
  }
  return found;
}

/** With commas, a browser asks for more: `rgb(1, 50%, 3)` is no colour. */
const fitsWithCommas = (name: string, parts: CssNode[]) => {
  const shares = parts.slice(name === 'hsl' ? 1 : 0).map(({ type }) => type);
  return new Set(shares).size === 1 && (name !== 'hsl' || shares[0] === 'Percentage');
};
const isPlace = (node: CssNode) => node.type === 'Identifier' && PLACES.has(node.name);
const withoutSpace = (node: { children: { toArray(): CssNode[] } }) =>
  node.children.toArray().filter(({ type }) => type !== 'WhiteSpace' && type !== 'Comment');

/** The parts between the commas. */
function split(nodes: CssNode[]): CssNode[][] {
  const parts: CssNode[][] = [[]];
  for (const node of nodes) {
    if (node.type === 'Operator' && node.value === ',') parts.push([]);
    else parts.at(-1)?.push(node);
  }
  return parts;
}

const list = (tokens: string[]) => tokens.map((token) => `\`--${token}\``).join(', ');
const start = (node: CssNode) => {
  const text = generate(node);
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
};
