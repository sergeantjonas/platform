/**
 * Which part of the tests this job of the pipeline has to run. The pipeline gives the
 * name of the part, the number of the job and how many jobs there are:
 *
 *   verify:part <name> <index> <total>
 *
 * Every job stops when the jobs in pipeline.yml are not exactly these parts, so a part
 * that has no job cannot go unnoticed.
 */
export function partOfJob<Name extends string>(names: Name[]): Name {
  const [name, index, total] = process.argv.slice(2);
  const part = names.find((known) => known === name);
  const isJob = index === String(names.indexOf(part as Name)) && total === String(names.length);
  if (part === undefined || !isJob) {
    console.error(
      `✗ This is part "${name}", number ${index} of ${total}. The pipeline needs one job for each of these, in this order: ${names.join(', ')}.`,
    );
    process.exit(1);
  }
  return part;
}
