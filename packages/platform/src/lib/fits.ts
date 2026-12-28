import { ask } from './postgres.ts';

/** A table as schema.ts describes it. */
export type Table = { schema: string; name: string; columns: Column[] };
export type Column = {
  name: string;
  /** In a way that Postgres understands, and not always as it says it itself. */
  type: string;
  /** What a type of the project's own can hold. */
  values: string[];
  required: boolean;
  hasDefault: boolean;
  isComputed: boolean;
  /** Whether the code gets it as a `Date`. */
  isDate: boolean;
};

export const nameOf = ({ schema, name }: Table): string =>
  schema === 'public' ? name : `${schema}.${name}`;

/** Of a column that the code does not name. */
export const UNKNOWN = 'has to be filled in, and that code does not know it';
/** Of a column that the code always fills in. */
export const OPTIONAL = 'may be empty';

type There = Omit<Column, 'values' | 'isDate'> & {
  schema: string;
  table: string;
  values: string[] | null;
};

/**
 * Asks the database whether code with these tables can read and write in it, and
 * returns what is in the way. `isOwn` is for the code that the migrations belong
 * to: that has to say the same as the database, and not only get along with it.
 */
export function misfits(
  tables: Table[],
  container: string,
  database: string,
  { isOwn = false } = {},
): string[] {
  const { columns, types } = look(tables, container, database);
  return tables.flatMap((table) => {
    const name = nameOf(table);
    const there = columns.filter((one) => one.schema === table.schema && one.table === table.name);
    if (there.length === 0) return [`the table ${name} is not there`];
    const known = table.columns.flatMap((column) => {
      const at = `${name}.${column.name}`;
      const now = there.find((one) => one.name === column.name);
      if (now === undefined) return [`${at} is not there`];
      const missing = column.values.filter((value) => !now.values?.includes(value));
      const type = types[column.type];
      const isSame = now.type === type || (!isOwn && isLonger(now.type, type));
      return [
        !isSame && `${at} is ${now.type}, and not ${type ?? column.type}`,
        isSame &&
          missing.length > 0 &&
          `${at} does not take ${missing.map((value) => `"${value}"`).join(' or ')}`,
        now.required && !column.required && `${at} may not be empty`,
        now.isComputed && !column.isComputed && `${at} is computed, and cannot be written`,
        // The code leaves such a column out, and counts on Postgres to fill it in.
        column.hasDefault &&
          !now.hasDefault &&
          (column.required || isOwn) &&
          `${at} has no default`,
        isOwn && column.required && !now.required && `${at} ${OPTIONAL}`,
      ].filter((one) => one !== false);
    });
    const names = table.columns.map((column) => column.name);
    const others = there
      .filter((one) => !names.includes(one.name) && one.required && !one.hasDefault)
      .map((one) => `${name}.${one.name} ${UNKNOWN}`);
    return [...known, ...others];
  });
}

/** Whether a text only got more room, which no code notices. */
function isLonger(now: string, before: string | null | undefined): boolean {
  const lengthOf = (type = '') => {
    if (type === 'text' || type === 'character varying') return Number.POSITIVE_INFINITY;
    return Number(/^character varying\((\d+)\)$/.exec(type)?.[1]);
  };
  return lengthOf(now) >= lengthOf(before ?? '');
}

/** What is in the database, and how Postgres itself writes the types of schema.ts. */
function look(
  tables: Table[],
  container: string,
  database: string,
): { columns: There[]; types: Record<string, string | null> } {
  const wanted = JSON.stringify(tables).replaceAll("'", "''");
  const answer = ask(
    container,
    `with wanted as (
       select * from json_to_recordset('${wanted}') as t(schema text, name text, columns json)
     ), there as (
       select wanted.schema, wanted.name as table, attname as name,
              format_type(atttypid, atttypmod) as type, attnotnull as required,
              -- What goes in through a view gets the default of the table behind it.
              atthasdef or attidentity <> '' or relkind = 'v' as "hasDefault",
              attgenerated <> '' or attidentity = 'a' as "isComputed",
              (select json_agg(enumlabel) from pg_enum
                where enumtypid in (atttypid, (select typelem from pg_type where oid = atttypid))
              ) as values
         from wanted
         join pg_attribute on attrelid = to_regclass(format('%I.%I', wanted.schema, wanted.name))
         join pg_class on pg_class.oid = attrelid
        where attnum > 0 and not attisdropped
     ), types as (
       select distinct "column"->>'type' as type
         from wanted, json_array_elements(columns) as "column"
     )
     select json_build_object(
       'columns', (select coalesce(json_agg(there), '[]') from there),
       'types', (select coalesce(json_object_agg(type,
                   format_type(to_regtype(type), to_regtypemod(type))), '{}') from types)
     );`,
    database,
  );
  return JSON.parse(answer);
}
