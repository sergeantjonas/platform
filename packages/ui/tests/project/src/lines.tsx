import { Button } from '@vyoh/ui/button';
import { Lines, type Values } from '@vyoh/ui/lines';
import { useState } from 'react';

const some = (count: number): number[] => Array.from({ length: count }, (_, i) => 20 + (i % 7));
const without = (...steps: number[]): Values =>
  some(100).map((value, i) => (steps.includes(i) ? null : value));

/** Counts how often it is asked for its values, so how often it is drawn. */
let asked = 0;
const memory = some(100);
const MEMORY = [
  {
    get values() {
      asked += 1;
      document.documentElement.dataset.asked = String(asked);
      return memory;
    },
  },
] as const;
/** The same each time, as a page keeps it with `useMemo`. */
const LIMIT = { value: 100, text: '100 MB' };
const JUST_NOW = [
  { at: -3, text: 'Before all of it' },
  { at: 50, text: 'In the middle' },
  { at: 100.5, text: 'Just now' },
  { at: 101.8, text: 'Newer than the values' },
];

export function LinesPage() {
  const [turn, setTurn] = useState(0);
  return (
    // Without room at the sides, so that what reaches out of a graph would be noticed.
    <main className="grid gap-4">
      <h1>Lines</h1>
      <Button onClick={() => setTurn(turn + 1)}>Drawn {turn} times more</Button>
      <Lines
        label="Memory of hello: 21 MB of 100"
        lines={MEMORY}
        max={100}
        limit={LIMIT}
        after={1}
        marks={JUST_NOW}
      />
      <Lines
        label="Answer time"
        lines={[{ values: without(20, 50, 51) }]}
        max={100}
        after={1}
        spans={[
          { from: -9, until: -2, text: 'Long over' },
          { from: -2, until: 1, text: 'From before' },
          { from: 50.2, until: 51.4, text: 'One' },
          { from: 50.2, until: 51.1, text: 'Two' },
          { from: 103, until: 103.5, text: 'This moment' },
        ]}
      />
      <Lines
        label="Young"
        lines={[{ values: some(100).map((value, i) => (i < 70 ? null : value)) }]}
        max={100}
        first={70}
      />
      <Lines
        label="Silent"
        lines={[{ values: some(100).map((value, i) => (i > 90 ? null : value)) }]}
        max={100}
        after={100}
        ahead={{ at: 150, to: 80 }}
      />
      <Lines label="Empty" lines={[{ values: [null] }]} max={0} ahead={{ at: 1, to: 1 }} />
      <Lines
        label="In and out"
        lines={[
          { name: 'in', values: [null, 5, null, null] },
          { name: 'out', values: [null, null, 10, null] },
        ]}
        max={10}
      />
      <Lines
        label="With its highest"
        lines={[{ values: [2, 4, null, 6], highest: [3, null, null, 20] }]}
        max={10}
      />
    </main>
  );
}
