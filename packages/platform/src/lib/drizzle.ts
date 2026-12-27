// Which Drizzle belongs to a version of `@vyoh/server`. `platform update` writes
// it, `verify` compares, and so does the bot that opens the updates.
//
// The bot has no packages of ours in its image. So this file imports nothing.

type Group = 'dependencies' | 'devDependencies';

export type Manifest = Partial<Record<Group | 'peerDependencies', Record<string, string>>>;

export type Misfit = {
  library: string;
  /** Where package.json names it. */
  group: Group;
  version: string;
  wanted: string;
};

/**
 * Where a package.json names another Drizzle than the one that `server`, the
 * package.json of `@vyoh/server`, works with. Only for a project with a database.
 */
export function findMisfits(manifest: Manifest, server: Manifest): Misfit[] {
  // Both are released together, with the same number.
  const wanted = server.peerDependencies?.['drizzle-orm'];
  if (wanted === undefined) throw new Error('@vyoh/server names no version of drizzle-orm.');
  return (['dependencies', 'devDependencies'] as const).flatMap((group) =>
    ['drizzle-orm', 'drizzle-kit'].flatMap((library) => {
      const version = manifest[group]?.[library];
      // A project that brings another tool names none.
      if (version === undefined || version === wanted) return [];
      return [{ library, group, version, wanted }];
    }),
  );
}
