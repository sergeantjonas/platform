import { Bar, Bars } from '@vyoh/ui/bars';
import { Button } from '@vyoh/ui/button';
import { RelativeTime } from '@vyoh/ui/relative-time';
import { SortHeading, Table } from '@vyoh/ui/table';
import { type ReactNode, useState } from 'react';

const PROJECTS = [
  { name: 'hello', server: 'vyoh', memory: 171, live: '2026-12-26' },
  { name: 'artifacts', server: 'vyoh', memory: 104, live: '2026-12-28' },
  { name: 'status.vyoh.gg', server: 'argus', memory: 18, live: '2026-12-27' },
];
type By = 'name' | 'memory' | 'live';
type Sort = By | `-${By}`;

const sorted = (sort: Sort) => {
  const by = sort.replace('-', '') as By;
  const rows = PROJECTS.toSorted((a, b) => (a[by] < b[by] ? -1 : 1));
  return sort.startsWith('-') ? rows.reverse() : rows;
};

/** Minutes, as `ago` of `@vyoh/server/dates` gives them. */
let asked = 0;
function minutesAgo(at: string | Date, now: Date) {
  asked += 1;
  document.documentElement.dataset.asked = String(asked);
  const passed = now.getTime() - new Date(at).getTime();
  const minutes = Math.floor(passed / 60_000);
  return { text: `${minutes} min ago`, changesIn: 60_000 - (passed % 60_000) };
}
/** One that changes seldom, as after an hour. */
function hoursAgo(at: string | Date, now: Date) {
  const passed = now.getTime() - new Date(at).getTime();
  return {
    text: `${Math.floor(passed / 3_600_000)} h ago`,
    changesIn: 3_600_000 - (passed % 3_600_000),
  };
}

export function FiguresPage() {
  const [sort, setSort] = useState<Sort>('name');
  const [at, setAt] = useState('2026-12-28T12:00:00Z');
  const link = (props: { className: string; children: ReactNode }, next: Sort) => (
    <a
      {...props}
      href={`?figures&sort=${next}`}
      onClick={(event) => {
        event.preventDefault();
        setSort(next);
      }}
    />
  );
  return (
    <main className="grid gap-6 p-4">
      <h1>Figures</h1>
      <p>
        <RelativeTime at={at} ago={minutesAgo} title="28 Dec 2026, 13:00" data-testid="minutes" />,{' '}
        <RelativeTime at={new Date('2026-12-28T10:00:00Z')} ago={hoursAgo} data-testid="hours" />
      </p>
      <Button onClick={() => setAt('2026-12-28T11:00:00Z')}>An hour earlier</Button>
      <Table label="Projects">
        <thead>
          <tr>
            <SortHeading by="name" sort={sort} link={link}>
              Name
            </SortHeading>
            <th scope="col">Server</th>
            <SortHeading by="memory" sort={sort} link={link} descendingFirst className="ui-number">
              Memory
            </SortHeading>
            <SortHeading by="live" sort={sort} link={link} descendingFirst>
              Live since
            </SortHeading>
            <th scope="col">Address</th>
          </tr>
        </thead>
        <tbody>
          {sorted(sort).map(({ name, server, memory, live }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{server}</td>
              <td className="ui-number">
                {memory} MB
                <Bar value={memory} max={256} />
              </td>
              <td className="whitespace-nowrap">{live}</td>
              <td>
                <a href={`#${name}`}>{name}.vyoh.gg</a>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Bar value={71} max={256} label="71 of 256 MB" />
      <Bars
        label="Backups of a week"
        bars={[
          { label: 'Mon', value: 36, text: '36 MB' },
          { label: 'Tue', value: 18, text: '18 MB', state: 'warning' },
          { label: 'Wed', value: null, text: 'failed', state: 'danger' },
          { label: 'Thu', value: 0, text: '0 MB' },
        ]}
      />
      <Bars
        label="Backups of a month"
        bars={Array.from({ length: 30 }, (_, i) => ({
          label: `${i + 1} Dec`,
          value: i + 1,
          text: `${i + 1} MB`,
        }))}
      />
    </main>
  );
}
