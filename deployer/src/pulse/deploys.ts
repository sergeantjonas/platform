import type { Fact } from '../../../packages/platform/src/lib/pulse.ts';
import { isAboutSite, type Line, linesOf } from '../history.ts';

/** What pulse hears about each line of the history, and nothing for one that was cut off. */
export function factsIn(history: string): (Fact | undefined)[] {
  /** The last result of each project, for when its site is back after that. */
  const results = new Map<string, Line>();
  return linesOf(history).map((line) => {
    if (!line) return undefined;
    const { project, deployNumber, commit, result, time } = line;
    if (!isAboutSite(line)) results.set(project, line);
    // The site is back, and a deploy that failed before that is still the last one.
    const says = result === 'back' ? (results.get(project) ?? line) : line;
    const isGood = says.result === 'live' || says.result === 'back';
    return {
      id: `${project}/${deployNumber}/${result}/${time}`,
      type: 'gg.vyoh.deploy',
      subject: project,
      time,
      data: {
        outcome: isGood ? 'ok' : 'failed',
        ...(!isGood && { text: says.reason ?? 'the history does not say why' }),
        deployNumber,
        commit,
        result,
      },
    };
  });
}
