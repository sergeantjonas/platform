// Reads the tables that a project's schema.ts describes, and writes them to a
// file. It is copied to a folder with the `src` of one commit, and runs there: a
// second copy of Drizzle would not know the tables of the first.

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { is } from 'drizzle-orm';
import { getTableConfig, type PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Column, Table } from './fits.ts';

const [schemaFile = '', answerFile = ''] = process.argv.slice(2);
const schema = await import(pathToFileURL(resolve(schemaFile)).href);

const tables = Object.values(schema)
  .filter((one): one is PgTable => is(one, PgTable))
  .map((one): Table => {
    const { schema = 'public', name, columns, primaryKeys } = getTableConfig(one);
    // Postgres refuses an empty value in these, whether schema.ts says so or not.
    const keys = primaryKeys.flatMap((key) => key.columns.map((column) => column.name));
    return { schema, name, columns: columns.map((column) => describe(column, keys)) };
  });
writeFileSync(answerFile, JSON.stringify(tables));

function describe(column: PgColumn, keys: string[]): Column {
  const type = column.getSQLType();
  const isSerial = /^(small|big)?serial$/.test(type);
  return {
    name: column.name,
    type: `${typeOf(column, type)}${column.dimensions ? '[]' : ''}`,
    values: 'enum' in column ? (column.enumValues ?? []) : [],
    required: column.notNull || keys.includes(column.name),
    // Not one that Drizzle fills in itself, with $defaultFn.
    hasDefault: column.default !== undefined || isSerial || column.generatedIdentity !== undefined,
    isComputed: column.generated !== undefined || column.generatedIdentity?.type === 'always',
    isDate: column.dataType === 'object date',
  };
}

/** The name of a type of the project's own can have capitals. */
function typeOf(column: PgColumn, type: string): string {
  if ('enum' in column) {
    const { schema, enumName } = column.enum as { schema?: string; enumName: string };
    return [schema ?? 'public', enumName]
      .map((name) => `"${name.replaceAll('"', '""')}"`)
      .join('.');
  }
  // No types of Postgres, but a whole number with a default.
  if (type === 'smallserial') return 'smallint';
  if (type === 'bigserial') return 'bigint';
  return type === 'serial' ? 'integer' : type;
}
