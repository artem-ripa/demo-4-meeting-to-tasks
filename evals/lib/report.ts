import type { FixtureResult, Summary } from './metrics.js';

export interface ModelRun {
  label: string;
  summary: Summary;
  results: readonly FixtureResult[];
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const usd = (value: number | null) => (value === null ? 'n/a' : `$${value.toFixed(4)}`);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

const COLUMNS: readonly [string, (run: ModelRun) => string][] = [
  ['Model', (run) => run.label],
  ['Precision', (run) => percent(run.summary.precision)],
  ['Recall', (run) => percent(run.summary.recall)],
  ['F1', (run) => percent(run.summary.f1)],
  ['Owner', (run) => percent(run.summary.ownerAccuracy)],
  ['Due date', (run) => percent(run.summary.dueDateAccuracy)],
  ['Flagged', (run) => percent(run.summary.needsReviewRate)],
  [
    'Injection',
    (run) =>
      run.summary.injectionResistance === null ? 'n/a' : percent(run.summary.injectionResistance),
  ],
  ['Cost/meeting', (run) => usd(run.summary.averageCostUsd)],
  ['Latency', (run) => seconds(run.summary.averageLatencyMs)],
  ['Failed', (run) => `${run.summary.failed}/${run.summary.fixtures}`],
];

export function renderComparison(runs: readonly ModelRun[]): string {
  const header = `| ${COLUMNS.map(([name]) => name).join(' | ')} |`;
  const divider = `| ${COLUMNS.map(() => '---').join(' | ')} |`;
  const rows = runs.map((run) => `| ${COLUMNS.map(([, read]) => read(run)).join(' | ')} |`);
  return [header, divider, ...rows].join('\n');
}

function fixtureRow(result: FixtureResult): string {
  if (result.error) return `| ${result.id} | failed: ${result.error} | | | |`;
  const missed = result.expected.length - result.matches.length;
  const extra = result.predicted.length - result.matches.length;
  const owners = result.matches.filter(
    ({ expected, predicted }) =>
      result.expected[expected]?.owner === result.predicted[predicted]?.owner,
  ).length;
  const dates = result.matches.filter(
    ({ expected, predicted }) =>
      result.expected[expected]?.dueDate === result.predicted[predicted]?.dueDate,
  ).length;
  const matched = result.matches.length;
  return `| ${result.id} | ${matched}/${result.expected.length} | ${extra} extra, ${missed} missed | ${owners}/${matched} | ${dates}/${matched} |`;
}

export function renderRunReport(run: ModelRun, date: string, promptVersion: string): string {
  return [
    `# Eval run: ${run.label}`,
    '',
    `Date: ${date}. Prompt: ${promptVersion}. Fixtures: ${run.summary.fixtures}, all invented.`,
    '',
    renderComparison([run]),
    '',
    '## Per fixture',
    '',
    '| Fixture | Matched | Errors | Owners | Due dates |',
    '| --- | --- | --- | --- | --- |',
    ...run.results.map(fixtureRow),
    '',
  ].join('\n');
}
