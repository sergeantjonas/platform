import { nameOf, type Table } from './fits.ts';

// Also with a number of digits, and as a list.
const WITHOUT_ZONE = /^timestamp(?!.*with time zone)\b/i;
const DAY = /^date\b/i;

/**
 * The columns that lose which moment or which day was meant. Drizzle takes a moment without
 * a zone for UTC, and `now()` of Postgres, plain SQL and every other tool for their own zone.
 */
export function unclearTimes(tables: Table[]): string[] {
  return tables.flatMap((table) =>
    table.columns.flatMap(({ name, type, isDate }) => {
      const at = `${nameOf(table)}.${name}`;
      if (WITHOUT_ZONE.test(type)) {
        return [
          `${at} is a moment without its zone. Write \`timestamp({ withTimezone: true })\`, or for a day without a time \`date()\`.`,
        ];
      }
      if (DAY.test(type) && isDate) {
        return [
          `${at} is a day that comes back as a \`Date\`, which is the day before in another zone. Write \`date()\`, which gives it as text.`,
        ];
      }
      return [];
    }),
  );
}
