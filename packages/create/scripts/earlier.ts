export type Run = { run_number: number; status: string };

/**
 * The numbers of the runs from before this one that are not over. `undefined` when this one
 * is not in the list, because GitHub's list can then miss an earlier one as well.
 */
export function earlierIn(runs: Run[], own: number): number[] | undefined {
  if (!runs.some(({ run_number }) => run_number === own)) return undefined;
  return runs
    .filter(({ run_number, status }) => run_number < own && status !== 'completed')
    .map(({ run_number }) => run_number);
}
