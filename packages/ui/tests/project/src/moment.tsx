import { Choice } from '@vyoh/ui/choice';
import { Lines, type Values } from '@vyoh/ui/lines';
import { MomentSlider, Moments, useKeptMoment, useMoment } from '@vyoh/ui/moment';
import { useMemo, useState } from 'react';

const some = (count: number): number[] => Array.from({ length: count }, (_, i) => 20 + (i % 7));

/** Counts how often a graph is asked for its values, so how often it is drawn. */
let asked = 0;
const counted = (values: Values) => ({
  get values() {
    asked += 1;
    document.documentElement.dataset.asked = String(asked);
    return values;
  },
});

/** A figure beside a graph, which follows the moment. */
const Shown = () => <output aria-label="Shown">{useMoment() ?? 'now'}</output>;

function Back() {
  const [kept, keep] = useKeptMoment();
  return (
    <button type="button" disabled={kept === null} onClick={() => keep(null)}>
      Back to now
    </button>
  );
}

const PERIODS = [
  { value: 'day', text: 'Day' },
  { value: 'week', text: 'Week' },
] as const;
const VIEWS = [
  { value: 'overview', text: 'Overview' },
  { value: 'timeline', text: 'Timeline' },
] as const;

export function MomentPage() {
  const [period, setPeriod] = useState<'day' | 'week'>('day');
  const [view, setView] = useState<'overview' | 'timeline'>('overview');
  const [start, setStart] = useState(1000);
  const [isBusy, setBusy] = useState(false);
  const count = period === 'day' ? 100 : 50;
  const lines = useMemo(() => [counted(some(count))] as const, [count]);
  return (
    <main className="grid gap-4 p-4">
      <h1>Moment</h1>
      <div className="flex flex-wrap gap-4">
        <Choice label="Period" options={PERIODS} value={period} onChange={setPeriod} />
        <Choice label="View" options={VIEWS} value={view} onChange={setView} />
        <button type="button" onClick={() => setStart(start + 2)}>
          Two steps on
        </button>
        <button type="button" onClick={() => setStart(start + 0.5)}>
          Half a step on
        </button>
        <label>
          <input type="checkbox" onChange={(event) => setBusy(event.currentTarget.checked)} />
          Clicks are for the page
        </label>
      </div>
      <Moments
        count={count}
        after={1}
        start={start}
        onClick={(event) => {
          if (isBusy) event.preventDefault();
        }}
      >
        <Shown /> <Back />
        <MomentSlider
          aria-label="Moment"
          say={(step) => (step === null ? 'Now' : `Hour ${step}`)}
        />
        <Lines key={view} label="Memory" lines={lines} max={40} after={1} />
        <details>
          <summary>
            <Lines label="In a row" lines={lines} max={40} after={1} />
          </summary>
          What it opens to
        </details>
        <Lines label="Disk" apart lines={lines} max={40} after={100} />
      </Moments>
    </main>
  );
}
