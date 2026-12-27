// What a secret of a project can be called.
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
