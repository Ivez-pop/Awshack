import { useCallback, useState } from 'react';
import type { z } from 'zod';
import { Card, EmptyState, ErrorState, LoadingState } from '@cep/ui';
import type { DashboardSchema } from '@contracts/modules/analytics/schemas';
import { api } from '../api';
import { analyticsApi } from '../api/analytics';
import type { DashboardRole } from '../api/analytics';
import { useAsync } from '../api/use-async';
import { useAuth } from '../auth/auth-context';

const analytics = analyticsApi(api);
type Widget = z.infer<typeof DashboardSchema>['widgets'][number];

const label = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/[_-]/g, ' ').replace(/^./, (c) => c.toUpperCase());
const cell = (v: unknown) => {
  if (v === null || v === undefined) return '–';
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v)) return new Date(v).toLocaleString();
  if (typeof v === 'number' && !Number.isInteger(v)) return v.toFixed(1);
  return typeof v === 'object' ? JSON.stringify(v) : String(v).replace(/_/g, ' ');
};
const HIDDEN = new Set(['eventId', 'registrationId']);

/** Renders any dashboard widget: stats as tiles, tables from their row keys, series as bars. */
export function WidgetView({ w }: { w: Widget }) {
  if (w.kind === 'stat') {
    const entries = Object.entries((w.data ?? {}) as Record<string, unknown>);
    return entries.length ? <div className="cep-stats">{entries.map(([k, v]) => <div key={k}><strong>{cell(v)}</strong><span>{label(k)}</span></div>)}</div> : <EmptyState title="No data yet" />;
  }
  if (w.kind === 'table') {
    const rows = (w.data ?? []) as Record<string, unknown>[];
    if (!rows.length) return <EmptyState title="Nothing here yet" />;
    const cols = Object.keys(rows[0]!).filter((c) => !HIDDEN.has(c));
    return <div className="cep-scroll"><table><thead><tr>{cols.map((c) => <th key={c}>{label(c)}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c}>{cell(r[c])}</td>)}</tr>)}</tbody></table></div>;
  }
  const points = (w.data ?? []) as { bucket: string; value: number }[];
  if (!points.length) return <EmptyState title="No activity in this period" />;
  const max = Math.max(...points.map((p) => p.value), 1);
  return <ul className="cep-bars">{points.map((p) => <li key={p.bucket}><span>{new Date(p.bucket).toLocaleDateString()}</span><i style={{ width: `${(p.value / max) * 100}%` }} /><b>{p.value}</b></li>)}</ul>;
}

export function DashboardPage() {
  const { session } = useAuth();
  const mine = (['student', 'organizer', 'volunteer', 'faculty', 'admin'] as const).filter((r) => session!.roles.includes(r));
  const [role, setRole] = useState<DashboardRole>(mine.includes('organizer') ? 'organizer' : mine[0] ?? 'student');
  const load = useCallback((s: AbortSignal) => analytics.dashboard(role, s), [role]);
  const { state, reload } = useAsync(load);
  return (
    <div>
      <h1>Dashboard</h1>
      {mine.length > 1 && <div className="cep-row" role="tablist">{mine.map((r) => <button key={r} type="button" role="tab" aria-selected={r === role} className={r === role ? 'cep-btn-primary' : ''} onClick={() => setRole(r)}>{label(r)}</button>)}</div>}
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load the dashboard" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.widgets.map((w) => <Card key={w.id} title={w.title}><WidgetView w={w} /></Card>)}
    </div>
  );
}
