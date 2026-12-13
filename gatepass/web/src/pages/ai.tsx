import { useCallback, useState } from 'react';
import type { z } from 'zod';
import { Button, Card, EmptyState, ErrorState, LoadingState } from '@cep/ui';
import type { ExtractionSchema } from '@contracts/modules/poster-ai/schemas';
import { api } from '../api';
import { aiApi } from '../api/ai';
import { useAsync } from '../api/use-async';

const ai = aiApi(api);
const message = (e: unknown) => (e instanceof Error ? e.message : 'Request failed');
type Extraction = z.infer<typeof ExtractionSchema>;
const LABEL: Record<string, string> = {
  title: 'Title', date: 'Date (YYYY-MM-DD)', start_time: 'Start time (HH:MM)', end_time: 'End time (HH:MM)', venue: 'Venue', eligibility: 'Eligibility',
  schedule: 'Schedule', registration_url: 'Registration link', registration_deadline: 'Registration deadline', contact: 'Contact',
};
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

/**
 * Upload a poster, review what the AI read (value, confidence, the exact poster text it came from), then confirm.
 * Nothing reaches the event until confirmed. Without `eventId` the confirmation creates a draft event.
 */
export function PosterScan({ eventId, onConfirmed }: { eventId?: string; onConfirmed: (eventId: string) => void }) {
  const [x, setX] = useState<Extraction | null>(null);
  const [edits, setEdits] = useState<Record<string, { action: 'accept' | 'edit' | 'reject'; value: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(label: string, f: () => Promise<void>) { setBusy(label); setError(null); try { await f(); } catch (e) { setError(message(e)); } finally { setBusy(null); } }
  const scan = (file?: File) => file && void run('Reading the poster… this can take up to 20 seconds', async () => {
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) throw new Error('Use a JPEG, PNG or PDF file.');
    if (file.size > 10_000_000) throw new Error('The file is larger than 10 MB.');
    const r = await ai.scanPoster(file, eventId);
    if (r.status === 'failed') throw new Error('The poster could not be read. Try a clearer image, or fill the form by hand.');
    setX(r);
    setEdits(Object.fromEntries(r.fields.map((f) => [f.field, { action: 'accept' as const, value: show(f.value) }])));
  });
  const fields = x ? [...new Map(x.fields.map((f) => [f.field, f])).values()] : [];
  const confirm = () => void run('Saving…', async () => {
    const reviewed = await ai.review(x!.id, fields.map((f) => {
      const e = edits[f.field]!;
      return e.action === 'edit' ? { field: f.field, action: 'edit', value: f.field === 'schedule' ? JSON.parse(e.value) : e.value } : { field: f.field, action: e.action };
    }));
    const done = await ai.confirm(reviewed.id, eventId);
    setX(null);
    onConfirmed(done.eventId!);
  });
  return (
    <Card title={eventId ? 'Update from a new poster' : 'Create from a poster'}>
      {!x && <p>Upload the event poster (JPEG, PNG or PDF). The AI reads it; you check every field before anything is saved.</p>}
      {!x && <input type="file" accept="image/jpeg,image/png,application/pdf" aria-label="Poster to scan" disabled={!!busy} onChange={(e) => scan(e.target.files?.[0])} />}
      {busy && <LoadingState label={busy} />}
      {x && (
        <>
          {x.issues.length > 0 && <ul>{x.issues.map((i) => <li key={`${i.kind}-${i.field}`} className="cep-error-text">{i.kind === 'missing' ? 'Missing' : 'Conflict'}: {i.detail}</li>)}</ul>}
          {fields.length === 0 && <EmptyState title="Nothing could be read from this poster" hint="Fill in the event form by hand." />}
          <div className="cep-scroll"><table>
            <thead><tr><th>Field</th><th>Value</th><th>Confidence</th><th>From the poster</th><th>Decision</th></tr></thead>
            <tbody>{fields.map((f) => {
              const e = edits[f.field]!;
              return (
                <tr key={f.field}>
                  <td>{LABEL[f.field] ?? f.field}</td>
                  <td>{e.action === 'edit' ? <input aria-label={`${LABEL[f.field]} value`} value={e.value} onChange={(ev) => setEdits((m) => ({ ...m, [f.field]: { ...e, value: ev.target.value } }))} /> : show(f.value)}</td>
                  <td>{Math.round(f.confidence * 100)}%</td>
                  <td><small>“{f.sourceText}”</small></td>
                  <td><select aria-label={`${LABEL[f.field]} decision`} value={e.action} onChange={(ev) => setEdits((m) => ({ ...m, [f.field]: { ...e, action: ev.target.value as 'accept' } }))}>
                    <option value="accept">Accept</option><option value="edit">Edit</option><option value="reject">Reject</option>
                  </select></td>
                </tr>
              );
            })}</tbody>
          </table></div>
          <div className="cep-row">
            <Button type="button" disabled={!!busy} onClick={confirm}>{eventId ? 'Apply to event' : 'Create draft event'}</Button>
            <Button type="button" variant="ghost" onClick={() => setX(null)}>Discard</Button>
          </div>
        </>
      )}
      {error && <ErrorState title="Poster scan" message={error} />}
    </Card>
  );
}

/** Event assistant for attendees: answers only from confirmed event info, with sources; unknowns go to the organisers. */
export function AssistantChat({ eventId }: { eventId: string }) {
  const [conv, setConv] = useState<string | null>(null);
  const [turns, setTurns] = useState<{ q: string; a: string; sources: string[]; forwarded: boolean; id: string; rated?: boolean }[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function ask() {
    const q = text.trim();
    if (!q) return;
    setBusy(true); setError(null);
    try {
      const id = conv ?? (await ai.startConversation(eventId)).conversationId;
      setConv(id);
      const r = await ai.ask(eventId, id, q);
      setTurns((t) => [...t, { q, id: r.messageId, a: r.answer ?? 'I could not find that in the event information. I have passed your question to the organisers; you will get a notification when they answer.', sources: r.citations.map((c) => c.title), forwarded: r.forwardedToOrganizer }]);
      setText('');
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return (
    <Card title="Ask about this event">
      {turns.map((t) => (
        <div key={t.id} className="cep-chat">
          <p><strong>You:</strong> {t.q}</p>
          <p style={{ whiteSpace: 'pre-line' }}><strong>Assistant:</strong> {t.a}</p>
          {t.sources.length > 0 && <p><small>Sources: {t.sources.join(' · ')}</small></p>}
          {!t.forwarded && !t.rated && <div className="cep-row"><small>Helpful?</small>
            {[true, false].map((h) => <Button key={String(h)} type="button" variant="ghost" onClick={() => void ai.feedback(t.id, h).then(() => setTurns((x) => x.map((y) => (y.id === t.id ? { ...y, rated: true } : y))))}>{h ? 'Yes' : 'No'}</Button>)}</div>}
        </div>
      ))}
      <form className="cep-filters" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        <input aria-label="Your question" placeholder="When does it start? Who can attend?" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} style={{ flex: 1 }} />
        <button type="submit" disabled={busy}>{busy ? 'Thinking…' : 'Ask'}</button>
      </form>
      {error && <ErrorState title="The assistant is unavailable" message={error} />}
    </Card>
  );
}

/** Organiser side: FAQs, questions the assistant could not answer, and the knowledge versions built from confirmed sources. */
export function AssistantAdmin({ eventId }: { eventId: string }) {
  const load = useCallback((s: AbortSignal) => Promise.all([ai.faqs(eventId, s), ai.unanswered(eventId, s), ai.knowledge(eventId, s)]), [eventId]);
  const { state, reload } = useAsync(load);
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setError(null); try { await f(); reload(); } catch (e) { setError(message(e)); } };
  if (state.status === 'loading') return <Card title="Event assistant"><LoadingState /></Card>;
  if (state.status === 'error') return <Card title="Event assistant"><ErrorState title="Could not load the assistant" message={state.error.message} onRetry={reload} /></Card>;
  const [faqs, open, versions] = state.data;
  return (
    <Card title="Event assistant">
      <p>The assistant answers only from confirmed event details, announcements and approved FAQs. {versions[0] ? `Knowledge v${versions[0].version} (${versions[0].documentCount} sources).` : 'No knowledge built yet.'}{' '}
        <Button type="button" variant="ghost" onClick={() => void run(() => ai.refreshKnowledge(eventId))}>Rebuild now</Button></p>
      <h3>Unanswered questions</h3>
      {open.filter((q) => q.status === 'open').length === 0 ? <EmptyState title="None waiting" /> : <ul>{open.filter((q) => q.status === 'open').map((q) => (
        <li key={q.id}>{q.question} <Button type="button" variant="ghost" onClick={() => { const a = window.prompt(`Answer: ${q.question}`)?.trim(); if (a) void run(() => ai.answerUnanswered(q.id, a, true)); }}>Answer and add to FAQ</Button></li>
      ))}</ul>}
      <h3>FAQ</h3>
      {faqs.length === 0 && <EmptyState title="No FAQs yet" />}
      <ul>{faqs.map((f) => (
        <li key={f.id} className={f.status === 'archived' ? 'cep-muted' : ''}><strong>{f.question}</strong> {f.answer} <small>({f.status})</small>{' '}
          <Button type="button" variant="ghost" onClick={() => void run(() => ai.updateFaq(f.id, { status: f.status === 'archived' ? 'approved' : 'archived' }))}>{f.status === 'archived' ? 'Restore' : 'Archive'}</Button></li>
      ))}</ul>
      <form onSubmit={(e) => { e.preventDefault(); const fm = e.currentTarget, d = new FormData(fm); void run(async () => { await ai.createFaq(eventId, String(d.get('q') ?? ''), String(d.get('a') ?? '')); fm.reset(); }); }}>
        <input name="q" aria-label="FAQ question" placeholder="Question" required minLength={3} />
        <textarea name="a" aria-label="FAQ answer" placeholder="Answer" rows={2} required />
        <Button type="submit" variant="ghost">Add FAQ</Button>
      </form>
      {error && <ErrorState title="Could not update the assistant" message={error} />}
    </Card>
  );
}
