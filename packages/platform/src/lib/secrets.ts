// What a secret of a project is called, where its sealed file is, and what is in
// that. `platform secret` writes such a file, and the deployer opens it.
//
// The deployer has no packages in its image. So this file imports nothing.

/** The image and the deployer set these, and a secret must not take the place of one. */
const TAKEN = [
  ...['COMMIT', 'HOST', 'NODE_ENV', 'NODE_OPTIONS', 'PATH', 'PORT'],
  ...['DATABASE_URL', 'DEPLOY_CHECK', 'DEPLOY_NUMBER', 'EXAMPLE_SECRETS'],
];
/** As for any environment variable, which is how a project gets it. */
export const SECRET_NAME = new RegExp(`^(?!(?:${TAKEN.join('|')})$)[A-Z][A-Z0-9_]*$`);

/** Tells a project that its secrets are the examples from its project file. */
export const EXAMPLE_SECRETS = 'EXAMPLE_SECRETS';

/** In the repo with the server's list. */
export const SECRETS_FOLDER = 'secrets';
export const sealedFile = (project: string, name: string) =>
  `${SECRETS_FOLDER}/${project}/${name}.age`;

/** Linux gives a program no longer text than 128 kB in one variable. */
const MOST_BYTES = 32_000;

/** Why this cannot be a value, if so. It never quotes the value. */
export function faultInValue(value: string): string | undefined {
  if (value === '') return 'it is empty';
  if (Buffer.byteLength(value) > MOST_BYTES) return `it is longer than ${MOST_BYTES / 1000} kB`;
  // A key in a file can have lines, and nothing real has a zero or an escape in it.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: those are what it looks for.
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
    return 'it has an invisible character, such as an arrow key gives';
  return undefined;
}

/** Whose secret it is. Names of repos on GitHub do not differ by their capitals. */
type Owner = { project: string; repo: string; name: string };

/**
 * What is sealed: the value, with whose it is. Everyone who can write in the repo
 * with the list could copy a sealed file to another project, or give the project
 * on the list another repo. That one then gets nothing.
 */
export const toSeal = ({ project, repo, name }: Owner, value: string) =>
  JSON.stringify({ project, repo, name, value });

/** The value in an opened file, or why this project does not get it. Never quotes it. */
export function readOpened(
  text: string,
  owner: Owner,
): { value: string; fault?: undefined } | { fault: string; value?: undefined } {
  let content: Partial<Owner & { value: string }> | null;
  try {
    content = JSON.parse(text);
  } catch {
    // The parser would quote a part of it.
    return { fault: 'was not sealed by `platform secret`' };
  }
  const { project, repo, name, value } = content ?? {};
  if (typeof value !== 'string' || typeof repo !== 'string') {
    return { fault: 'was not sealed by `platform secret`' };
  }
  if (project !== owner.project || name !== owner.name) {
    return { fault: 'was sealed for another project, or under another name' };
  }
  if (repo.toLowerCase() !== owner.repo.toLowerCase()) {
    return { fault: `was sealed for another repo than ${owner.repo}` };
  }
  const fault = faultInValue(value);
  return fault === undefined ? { value } : { fault: `cannot be used: ${fault}` };
}
