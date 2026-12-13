import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Card, EmptyState, ErrorState, Field, LoadingState } from '@cep/ui';
import { api } from '../api';
import { notificationsApi } from '../api/notifications';
import { useAsync } from '../api/use-async';

const n = notificationsApi(api);
const message = (e: unknown) => (e instanceof Error ? e.message : 'Request failed');
const POLL_MS = 5000;

/** Re-runs `load` every few seconds while mounted (the REST fallback for the live room). */
function useLive<T>(load: (s: AbortSignal) => Promise<T>) {
  const r = useAsync(load);
  useEffect(() => { const t = setInterval(r.reload, POLL_MS); return () => clearInterval(t); }, [r.reload]);
  return r;
}
function useRun(after: () => void) {
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setError(null); try { await f(); after(); } catch (e) { setError(message(e)); } };
  return { error, run };
}

/** Public announcements, pinned first. Organisers can post (optionally notifying registrants) and pin. */
export function Announcements({ eventId, manager = false }: { eventId: string; manager?: boolean }) {
  const load = useCallback((s: AbortSignal) => n.announcements(eventId, s), [eventId]);
  const { state, reload } = useAsync(load);
  const { error, run } = useRun(reload);
  if (!manager && state.status === 'success' && state.data.length === 0) return null;
  return (
    <Card title="Announcements">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load announcements" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No announcements yet" />}
      {state.status === 'success' && state.data.map((a) => (
        <article key={a.id}>
          <h3>{a.pinned && '📌 '}{a.title}</h3>
          <p style={{ whiteSpace: 'pre-line' }}>{a.body}</p>
          <p><small>{new Date(a.createdAt).toLocaleString()}</small>{manager && <> <Button type="button" variant="ghost" onClick={() => void run(() => n.pin(a.id, !a.pinned))}>{a.pinned ? 'Unpin' : 'Pin'}</Button></>}</p>
        </article>
      ))}
      {manager && (
        <form onSubmit={(e) => {
          e.preventDefault();
          const f = e.currentTarget, d = new FormData(f);
          void run(async () => { await n.announce(eventId, { title: String(d.get('title') ?? ''), body: String(d.get('body') ?? ''), notifyRegistrants: d.get('notify') === 'on' }); f.reset(); });
        }}>
          <Field label="Title" name="title" required />
          <div className="cep-field"><label htmlFor="ann-body">Message</label><textarea id="ann-body" name="body" rows={3} required /></div>
          <label><input type="checkbox" name="notify" defaultChecked /> Notify registrants (in-app and email, per their preferences)</label>
          <Button type="submit">Post announcement</Button>
        </form>
      )}
      {error && <ErrorState title="Could not update announcements" message={error} />}
    </Card>
  );
}

function Chat({ eventId, manager }: { eventId: string; manager: boolean }) {
  const load = useCallback((s: AbortSignal) => n.messages(eventId, s), [eventId]);
  const { state, reload } = useLive(load);
  const { error, run } = useRun(reload);
  const [text, setText] = useState('');
  if (state.status === 'error' && state.error.message.startsWith('Only registered')) return <EmptyState title="Event room" hint="Register for this event to join its chat, Q&A and polls." />;
  return (
    <Card title="Chat">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load the chat" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No messages yet" hint="Say hello." />}
      {state.status === 'success' && <ul className="cep-chat">{state.data.map((m) => (
        <li key={m.id} className={m.status !== 'visible' ? 'cep-muted' : ''}>
          <strong>{m.displayName}</strong> <small>{new Date(m.createdAt).toLocaleTimeString()}</small>{m.status === 'hidden' && <small> · hidden</small>}
          <div>{m.body}</div>
          <div className="cep-row">
            {!manager && <Button type="button" variant="ghost" onClick={() => { const r = window.prompt('Why are you reporting this message?')?.trim(); if (r) void run(() => n.report(m.id, r)); }}>Report</Button>}
            {manager && m.status === 'visible' && <Button type="button" variant="ghost" onClick={() => void run(() => n.hide(m.id))}>Hide</Button>}
            {manager && <Button type="button" variant="ghost" onClick={() => void run(() => n.mute(eventId, m.userId, 60))}>Mute 1 h</Button>}
          </div>
        </li>
      ))}</ul>}
      <form className="cep-filters" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void run(async () => { await n.post(eventId, text.trim()); setText(''); }); }}>
        <input aria-label="Message" placeholder="Write a message" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} style={{ flex: 1 }} />
        <Button type="submit">Send</Button>
      </form>
      {error && <ErrorState title="Could not send" message={error} />}
    </Card>
  );
}

function Questions({ eventId, manager }: { eventId: string; manager: boolean }) {
  const load = useCallback((s: AbortSignal) => n.questions(eventId, s), [eventId]);
  const { state, reload } = useLive(load);
  const { error, run } = useRun(reload);
  if (state.status === 'error' && state.error.message.startsWith('Only registered')) return null;
  return (
    <Card title="Q&A">
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No questions yet" />}
      {state.status === 'success' && <ul>{state.data.map((q) => (
        <li key={q.id}>
          <strong>{q.body}</strong> · {q.upvotes} up <Button type="button" variant="ghost" onClick={() => void run(() => n.upvote(q.id))}>▲</Button>
          {q.answer ? <p>Answer: {q.answer}</p> : manager && <Button type="button" variant="ghost" onClick={() => { const a = window.prompt('Answer')?.trim(); if (a) void run(() => n.answer(q.id, a)); }}>Answer</Button>}
        </li>
      ))}</ul>}
      {!manager && <form className="cep-filters" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; const q = String(new FormData(f).get('q') ?? '').trim(); if (q) void run(async () => { await n.ask(eventId, q); f.reset(); }); }}>
        <input name="q" aria-label="Your question" placeholder="Ask the organisers" style={{ flex: 1 }} />
        <Button type="submit">Ask</Button>
      </form>}
      {error && <ErrorState title="Could not update Q&A" message={error} />}
    </Card>
  );
}

function Polls({ eventId, manager }: { eventId: string; manager: boolean }) {
  const load = useCallback((s: AbortSignal) => n.polls(eventId, s), [eventId]);
  const { state, reload } = useLive(load);
  const { error, run } = useRun(reload);
  if (state.status === 'error' && state.error.message.startsWith('Only registered')) return null;
  if (!manager && state.status === 'success' && state.data.length === 0) return null;
  return (
    <Card title="Polls">
      {state.status === 'success' && state.data.map((p) => {
        const total = p.options.reduce((a, o) => a + o.votes, 0) || 1;
        return (
          <div key={p.id}>
            <h3>{p.question} {p.status === 'closed' && <small>(closed)</small>}</h3>
            <ul className="cep-bars">{p.options.map((o) => (
              <li key={o.id}><span>{o.label}</span><i style={{ width: `${(o.votes / total) * 100}%` }} /><b>{o.votes}</b>
                {!manager && p.status === 'open' && <Button type="button" variant="ghost" onClick={() => void run(() => n.vote(p.id, o.id))}>Vote</Button>}</li>
            ))}</ul>
            {manager && p.status === 'open' && <Button type="button" variant="ghost" onClick={() => void run(() => n.closePoll(p.id))}>Close poll</Button>}
          </div>
        );
      })}
      {manager && <form onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget, d = new FormData(f);
        const options = String(d.get('options') ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
        void run(async () => { await n.createPoll(eventId, String(d.get('question') ?? ''), options); f.reset(); });
      }}>
        <Field label="Poll question" name="question" />
        <div className="cep-field"><label htmlFor="poll-options">Options (one per line, 2 to 10)</label><textarea id="poll-options" name="options" rows={3} /></div>
        <Button type="submit">Create poll</Button>
      </form>}
      {error && <ErrorState title="Could not update polls" message={error} />}
    </Card>
  );
}

/** Live room for registrants and the organiser; refreshes every few seconds. */
export function EventRoom({ eventId, manager = false }: { eventId: string; manager?: boolean }) {
  return (
    <section aria-label="Event room">
      <h2>Event room</h2>
      <Chat eventId={eventId} manager={manager} />
      <Questions eventId={eventId} manager={manager} />
      <Polls eventId={eventId} manager={manager} />
    </section>
  );
}

const CATEGORY: Record<string, string> = {
  registration: 'Registrations and waitlist', event_update: 'Changes to events I registered for', announcement: 'Event announcements',
  organizer_followed: 'New events from organizers I follow', chat_mention: 'Chat mentions', moderation: 'Moderation',
};

export function NotificationsPage() {
  const load = useCallback((s: AbortSignal) => Promise.all([n.inbox(s), n.preferences(s)]), []);
  const { state, reload } = useAsync(load);
  const { error, run } = useRun(reload);
  if (state.status === 'loading') return <LoadingState />;
  if (state.status === 'error') return <ErrorState title="Could not load notifications" message={state.error.message} onRetry={reload} />;
  const [inbox, prefs] = state.data;
  const toggle = (category: string, channel: string) => run(() => n.savePreferences({ preferences: prefs.preferences.map((p) => (p.category === category && p.channel === channel ? { ...p, enabled: !p.enabled } : p)) }));
  return (
    <div>
      <h1>Notifications</h1>
      {error && <ErrorState title="Could not update" message={error} />}
      <Card title={`Inbox (${inbox.filter((x) => !x.readAt).length} unread)`}>
        {inbox.length === 0 && <EmptyState title="Nothing yet" />}
        <ul>{inbox.map((x) => (
          <li key={x.id} className={x.readAt ? 'cep-muted' : ''}>
            <strong>{x.title}</strong> <small>{new Date(x.createdAt).toLocaleString()}</small>
            <div>{x.body} {x.eventId && <Link to={`/events/${x.eventId}`}>Open event</Link>}</div>
            {!x.readAt && <Button type="button" variant="ghost" onClick={() => void run(() => n.markRead(x.id))}>Mark read</Button>}
          </li>
        ))}</ul>
        {inbox.some((x) => !x.readAt) && <Button type="button" variant="ghost" onClick={() => void run(() => n.markAllRead())}>Mark all read</Button>}
      </Card>
      <Card title="Preferences">
        <table><thead><tr><th>Category</th><th>In-app</th><th>Email</th></tr></thead><tbody>
          {Object.keys(CATEGORY).map((c) => (
            <tr key={c}><td>{CATEGORY[c]}</td>
              {(['in_app', 'email'] as const).map((ch) => {
                const p = prefs.preferences.find((x) => x.category === c && x.channel === ch);
                return <td key={ch}><input type="checkbox" aria-label={`${CATEGORY[c]} by ${ch === 'email' ? 'email' : 'in-app'}`} checked={!!p?.enabled} onChange={() => void toggle(c, ch)} /></td>;
              })}
            </tr>
          ))}
        </tbody></table>
        <p><small>Per-organizer choices are set on each organizer you follow.</small></p>
      </Card>
    </div>
  );
}
