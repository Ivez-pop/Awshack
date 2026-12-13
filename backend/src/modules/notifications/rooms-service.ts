import type { z } from 'zod';
import type { Db } from '../../database/types';
import { AppError } from '../../shared';
import type { Actor } from '../../shared/event-access';
import { emitDomainEvent } from '../../shared/outbox';
import type { Principal } from '../../shared/types';
import type { CommsAccess, Membership } from './access';
import { keysetPage, pinnedFirst } from './paging';
import type * as s from './schemas';
import type { NotificationWorker } from './worker';

type Q<T extends z.ZodType> = z.infer<T>;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
/**
 * Per-user limits inside one event, on top of the per-IP route limits (users behind one campus NAT share an IP; one user
 * can use many). Organizers and admins are exempt. Soft limits: simultaneous requests can exceed them by a few.
 */
const FLOOD = { chat_messages: { max: 10, seconds: 30 }, event_questions: { max: 5, seconds: 600 } } as const;
/** Events whose published announcements anyone may read. */
const PUBLIC_EVENT_STATUSES = ['published', 'completed', 'cancelled'];

interface AnnouncementRow {
  id: string; event_id: string; title: string; body: string; status: 'draft' | 'published'; pinned_at: Date | null; notify_registrants: boolean;
  created_at: Date; updated_at: Date; published_at: Date | null;
}
const ANN = 'a.id, a.event_id, a.title, a.body, a.status, a.pinned_at, a.notify_registrants, a.created_at, a.updated_at, a.published_at';
const toAnnouncement = (r: AnnouncementRow) => ({
  id: r.id, eventId: r.event_id, title: r.title, body: r.body, status: r.status, pinned: r.pinned_at !== null,
  notifyRegistrants: r.notify_registrants, createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString(), publishedAt: iso(r.published_at),
});

interface MessageRow { id: string; event_id: string; user_id: string; display_name: string; body: string; status: 'visible' | 'hidden' | 'deleted'; created_at: Date }
const MSG = (extra = '') => `SELECT m.id, m.event_id, m.user_id, u.display_name, m.body, m.status, m.created_at${extra} FROM chat_messages m JOIN users u ON u.id = m.user_id`;

interface QuestionRow {
  id: string; event_id: string; body: string; status: 'visible' | 'hidden' | 'deleted'; pinned_at: Date | null; upvotes: number; mine: boolean;
  answer: string | null; answered_at: Date | null; created_at: Date;
}
const QUESTION = (me: string, extra = '') => `SELECT q.id, q.event_id, q.body, q.status, q.pinned_at, q.answer, q.answered_at, q.created_at${extra},
    (SELECT count(*)::int FROM event_question_upvotes v WHERE v.question_id = q.id) AS upvotes,
    EXISTS (SELECT 1 FROM event_question_upvotes v WHERE v.question_id = q.id AND v.user_id = ${me}) AS mine
  FROM event_questions q`;
const toQuestion = (r: QuestionRow) => ({
  id: r.id, eventId: r.event_id, body: r.body, status: r.status, pinned: r.pinned_at !== null, upvotes: r.upvotes, upvotedByMe: r.mine,
  answer: r.answer, answeredAt: iso(r.answered_at), createdAt: r.created_at.toISOString(),
});

interface PollRow {
  id: string; event_id: string; question: string; status: 'draft' | 'open' | 'closed'; results_visibility: 'live' | 'after_close' | 'manual';
  results_published_at: Date | null; opened_at: Date | null; closed_at: Date | null; created_at: Date;
}
const POLL = 'p.id, p.event_id, p.question, p.status, p.results_visibility, p.results_published_at, p.opened_at, p.closed_at, p.created_at';

/**
 * Announcements, chat, Q&A and polls of one event. Every method resolves the caller (CommsAccess) before touching data,
 * and every query is scoped by the event the item belongs to, so nothing crosses events.
 */
export class RoomsService {
  constructor(private readonly db: Db, private readonly access: CommsAccess, private readonly worker?: NotificationWorker) {}

  // ---- announcements ---------------------------------------------------------------------------------------------

  private async announcement(id: string): Promise<AnnouncementRow> {
    const { rows } = await this.db.query<AnnouncementRow>(`SELECT ${ANN} FROM event_announcements a WHERE a.id = $1 AND a.deleted_at IS NULL`, [id]);
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Not found.');
    return rows[0];
  }

  /** Turns a just-committed publish into notifications now, instead of on the worker's next tick. Best effort: the tick retries. */
  private async notifyNow() {
    try { await this.worker?.processOutbox(); } catch { /* the interval worker picks the event up */ }
  }

  async createAnnouncement(principal: Principal | null, eventId: string, b: Q<typeof s.CreateAnnouncementBody>) {
    const a = await this.access.actor(principal);
    await this.access.require(a, eventId, 'manage');
    const row = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<AnnouncementRow>(
        `INSERT INTO event_announcements AS a (event_id, author_id, title, body, status, notify_registrants, published_at, pinned_at)
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $5 = 'published' THEN now() END, CASE WHEN $7::boolean THEN now() END)
         RETURNING ${ANN}`,
        [eventId, a.userId, b.title, b.body, b.publish ? 'published' : 'draft', b.notifyRegistrants, b.pinned]);
      const r = rows[0]!;
      if (r.status === 'published' && r.notify_registrants) await emitDomainEvent(tx, r.id, { type: 'announcement.published', announcementId: r.id });
      return r;
    });
    if (row.status === 'published' && row.notify_registrants) await this.notifyNow();
    return toAnnouncement(row);
  }

  async listAnnouncements(principal: Principal | null, eventId: string, q: Q<typeof s.ListAnnouncementsQuery>) {
    // Public route: a signed-in caller may see more (drafts, non-public events); an anonymous one sees public announcements.
    let m: Membership | null = null;
    if (principal?.kind === 'user') {
      const a = await this.access.actor(principal).catch(() => null); // no active profile: reads like an anonymous caller
      if (a) m = await this.access.membership(a, eventId);
    }
    const { rows: ev } = await this.db.query<{ status: string }>('SELECT status FROM events WHERE id = $1', [eventId]);
    if (!ev[0] || (!m?.reader && !PUBLIC_EVENT_STATUSES.includes(ev[0].status))) throw new AppError('NOT_FOUND', 'Event not found.');
    const status = m?.manager ? q.status ?? null : 'published';
    if (q.status === 'draft' && !m?.manager) return { items: [], nextCursor: null };
    const page = await keysetPage<AnnouncementRow>(this.db,
      `SELECT ${ANN}, ${pinnedFirst('a')} AS sk_ts FROM event_announcements a
        WHERE a.event_id = $1 AND a.deleted_at IS NULL AND ($2::text IS NULL OR a.status = $2)
          AND ($3::boolean IS NULL OR (a.pinned_at IS NOT NULL) = $3)`,
      [eventId, status, q.pinned ?? null], q.cursor, q.limit);
    return { items: page.items.map(toAnnouncement), nextCursor: page.nextCursor };
  }

  private async manageAnnouncement(principal: Principal | null, id: string) {
    const a = await this.access.actor(principal);
    await this.access.requireItem(a, 'announcement', id, 'manage');
    return a;
  }

  async updateAnnouncement(principal: Principal | null, id: string, b: Q<typeof s.UpdateAnnouncementBody>) {
    await this.manageAnnouncement(principal, id);
    const { rows } = await this.db.query<AnnouncementRow>(
      `UPDATE event_announcements a SET title = COALESCE($2, title), body = COALESCE($3, body),
              notify_registrants = COALESCE($4, notify_registrants), updated_at = now()
        WHERE a.id = $1 AND a.deleted_at IS NULL RETURNING ${ANN}`, [id, b.title ?? null, b.body ?? null, b.notifyRegistrants ?? null]);
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Not found.');
    return toAnnouncement(rows[0]);
  }

  async publishAnnouncement(principal: Principal | null, id: string) {
    await this.manageAnnouncement(principal, id);
    const published = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<AnnouncementRow>(
        `UPDATE event_announcements a SET status = 'published', published_at = now(), updated_at = now()
          WHERE a.id = $1 AND a.status = 'draft' AND a.deleted_at IS NULL RETURNING ${ANN}`, [id]);
      const r = rows[0];
      if (r?.notify_registrants) await emitDomainEvent(tx, r.id, { type: 'announcement.published', announcementId: r.id });
      return r;
    });
    if (published?.notify_registrants) await this.notifyNow();
    return toAnnouncement(published ?? await this.announcement(id)); // already published: idempotent, no second notification
  }

  /** Back to draft: hidden from participants again. Notifications already sent stay sent; republishing does not repeat them. */
  async unpublishAnnouncement(principal: Principal | null, id: string) {
    await this.manageAnnouncement(principal, id);
    const { rows } = await this.db.query<AnnouncementRow>(
      `UPDATE event_announcements a SET status = 'draft', published_at = NULL, updated_at = now()
        WHERE a.id = $1 AND a.deleted_at IS NULL RETURNING ${ANN}`, [id]);
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Not found.');
    return toAnnouncement(rows[0]);
  }

  async deleteAnnouncement(principal: Principal | null, id: string) {
    await this.manageAnnouncement(principal, id);
    await this.db.query('UPDATE event_announcements SET deleted_at = now(), pinned_at = NULL, updated_at = now() WHERE id = $1', [id]);
    return { ok: true as const };
  }

  async pinAnnouncement(principal: Principal | null, id: string, pinned: boolean) {
    await this.manageAnnouncement(principal, id);
    const { rows } = await this.db.query<AnnouncementRow>(
      `UPDATE event_announcements a SET pinned_at = CASE WHEN $2::boolean THEN COALESCE(a.pinned_at, now()) END, updated_at = now()
        WHERE a.id = $1 AND a.deleted_at IS NULL RETURNING ${ANN}`, [id, pinned]);
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Not found.');
    return toAnnouncement(rows[0]);
  }

  // ---- chat ------------------------------------------------------------------------------------------------------

  private async floodCheck(table: keyof typeof FLOOD, eventId: string, userId: string) {
    const { max, seconds } = FLOOD[table];
    const { rows } = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table} WHERE event_id = $1 AND user_id = $2 AND created_at > now() - make_interval(secs => $3)`,
      [eventId, userId, seconds]);
    if (rows[0]!.n >= max) throw new AppError('RATE_LIMITED', `Slow down: at most ${max} per ${seconds} seconds in this event.`);
  }

  /** Deleted bodies are never returned; hidden ones only to moderators. */
  private toMessage(r: MessageRow, moderator: boolean) {
    const body = r.status === 'visible' || (r.status === 'hidden' && moderator) ? r.body : '';
    return { id: r.id, eventId: r.event_id, userId: r.user_id, displayName: r.display_name, body, status: r.status, createdAt: r.created_at.toISOString() };
  }

  async listMessages(principal: Principal | null, eventId: string, q: Q<typeof s.ListMessagesQuery>) {
    const a = await this.access.actor(principal);
    const m = await this.access.require(a, eventId, 'read');
    const page = await keysetPage<MessageRow>(this.db,
      `${MSG(', m.created_at AS sk_ts')}
        WHERE m.event_id = $1 AND ($2::timestamptz IS NULL OR m.created_at < $2) AND ($3::timestamptz IS NULL OR m.created_at > $3)`,
      [eventId, q.before ?? null, q.after ?? null], q.cursor, q.limit);
    return { items: page.items.map((r) => this.toMessage(r, m.manager)), nextCursor: page.nextCursor };
  }

  async postMessage(principal: Principal | null, eventId: string, body: string) {
    const a = await this.access.actor(principal);
    const m = await this.access.require(a, eventId, 'participate');
    if (m.eventStatus !== 'published') throw new AppError('CONFLICT', 'This event\'s chat is read-only.');
    // The room is created on first use; exactly one per event (UNIQUE event_id).
    await this.db.query('INSERT INTO chat_rooms (event_id) VALUES ($1) ON CONFLICT (event_id) DO NOTHING', [eventId]);
    const { rows: room } = await this.db.query<{ id: string; status: string; muted_until: Date | null }>(
      `SELECT r.id, r.status, (SELECT until FROM chat_mutes WHERE event_id = $1 AND user_id = $2 AND until > now()) AS muted_until
         FROM chat_rooms r WHERE r.event_id = $1`, [eventId, a.userId]);
    if (room[0]!.status !== 'open') throw new AppError('CONFLICT', 'This chat room is not open.');
    if (room[0]!.muted_until) throw new AppError('FORBIDDEN', `You are muted in this room until ${room[0]!.muted_until.toISOString()}.`);
    if (!m.manager) await this.floodCheck('chat_messages', eventId, a.userId);
    const { rows } = await this.db.query<{ id: string }>(
      'INSERT INTO chat_messages (room_id, event_id, user_id, body) VALUES ($1, $2, $3, $4) RETURNING id', [room[0]!.id, eventId, a.userId, body]);
    const { rows: msg } = await this.db.query<MessageRow>(`${MSG()} WHERE m.id = $1`, [rows[0]!.id]);
    return this.toMessage(msg[0]!, m.manager);
  }

  async deleteMessage(principal: Principal | null, id: string) {
    const a = await this.access.actor(principal);
    const m = await this.access.requireItem(a, 'message', id, 'read');
    const { rows } = await this.db.query<{ user_id: string }>('SELECT user_id FROM chat_messages WHERE id = $1', [id]);
    const own = rows[0]!.user_id === a.userId;
    if (!own && !m.manager) throw new AppError('FORBIDDEN', 'Only the author or a moderator can delete this message.');
    await this.db.query(
      `UPDATE chat_messages SET status = 'deleted', moderated_by = CASE WHEN $2::boolean THEN NULL ELSE $3::uuid END, moderated_at = CASE WHEN $2::boolean THEN NULL ELSE now() END
        WHERE id = $1`, [id, own, a.userId]);
    return { ok: true as const };
  }

  async hideMessage(principal: Principal | null, id: string) {
    const a = await this.access.actor(principal);
    await this.access.requireItem(a, 'message', id, 'manage');
    await this.db.query(`UPDATE chat_messages SET status = 'hidden', moderated_by = $2, moderated_at = now() WHERE id = $1 AND status = 'visible'`, [id, a.userId]);
    return { ok: true as const };
  }

  async muteUser(principal: Principal | null, eventId: string, b: Q<typeof s.MuteUserBody>) {
    const a = await this.access.actor(principal);
    await this.access.require(a, eventId, 'manage');
    const { rows } = await this.db.query<{ ok: boolean }>('SELECT EXISTS (SELECT 1 FROM users WHERE id = $1::uuid) AS ok', [b.userId]);
    if (!rows[0]?.ok) throw new AppError('NOT_FOUND', 'User not found.');
    await this.db.query(
      `INSERT INTO chat_mutes (event_id, user_id, until, muted_by) VALUES ($1, $2, now() + make_interval(mins => $3), $4)
       ON CONFLICT (event_id, user_id) DO UPDATE SET until = EXCLUDED.until, muted_by = EXCLUDED.muted_by`, [eventId, b.userId, b.minutes, a.userId]);
    return { ok: true as const };
  }

  /** Reports go to the administration queue (reports table); repeating an open report is a no-op. */
  private async report(a: Actor, targetType: 'chat_message' | 'event_question', id: string, reason: string) {
    await this.db.query(
      `INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES ($1, $2, $3, $4)
       ON CONFLICT (reporter_id, target_type, target_id) WHERE status = 'open' DO NOTHING`, [a.userId, targetType, id, reason]);
    return { ok: true as const };
  }

  async reportMessage(principal: Principal | null, id: string, reason: string) {
    const a = await this.access.actor(principal);
    await this.access.requireItem(a, 'message', id, 'read');
    return this.report(a, 'chat_message', id, reason);
  }

  // ---- Q&A -------------------------------------------------------------------------------------------------------

  private async question(a: Actor, id: string): Promise<QuestionRow> {
    const { rows } = await this.db.query<QuestionRow>(`${QUESTION('$2')} WHERE q.id = $1`, [id, a.userId]);
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Not found.');
    return rows[0];
  }

  async listQuestions(principal: Principal | null, eventId: string, q: Q<typeof s.ListQuestionsQuery>) {
    const a = await this.access.actor(principal);
    const m = await this.access.require(a, eventId, 'read');
    const page = await keysetPage<QuestionRow>(this.db,
      `${QUESTION('$2', `, ${pinnedFirst('q')} AS sk_ts`)}
        WHERE q.event_id = $1 AND (q.status = 'visible' OR ($3::boolean AND q.status = 'hidden'))
          AND ($4::boolean IS NULL OR (q.answer IS NOT NULL) = $4)`,
      [eventId, a.userId, m.manager, q.answered ?? null], q.cursor, q.limit);
    return { items: page.items.map(toQuestion), nextCursor: page.nextCursor };
  }

  async askQuestion(principal: Principal | null, eventId: string, body: string) {
    const a = await this.access.actor(principal);
    const m = await this.access.require(a, eventId, 'participate');
    if (m.eventStatus !== 'published') throw new AppError('CONFLICT', 'Questions are closed for this event.');
    if (!m.manager) await this.floodCheck('event_questions', eventId, a.userId);
    const { rows } = await this.db.query<{ id: string }>('INSERT INTO event_questions (event_id, user_id, body) VALUES ($1, $2, $3) RETURNING id', [eventId, a.userId, body]);
    return toQuestion(await this.question(a, rows[0]!.id));
  }

  async upvoteQuestion(principal: Principal | null, id: string) {
    const a = await this.access.actor(principal);
    await this.access.requireItem(a, 'question', id, 'participate');
    const current = await this.question(a, id);
    if (current.status !== 'visible') throw new AppError('NOT_FOUND', 'Not found.');
    await this.db.query('INSERT INTO event_question_upvotes (question_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, a.userId]);
    return toQuestion(await this.question(a, id));
  }

  private async moderateQuestion(principal: Principal | null, id: string) {
    const a = await this.access.actor(principal);
    await this.access.requireItem(a, 'question', id, 'manage');
    return a;
  }

  async answerQuestion(principal: Principal | null, id: string, answer: string) {
    const a = await this.moderateQuestion(principal, id);
    await this.db.query('UPDATE event_questions SET answer = $3, answered_by = $2, answered_at = now() WHERE id = $1', [id, a.userId, answer]);
    return toQuestion(await this.question(a, id));
  }

  async pinQuestion(principal: Principal | null, id: string, pinned: boolean) {
    const a = await this.moderateQuestion(principal, id);
    await this.db.query('UPDATE event_questions SET pinned_at = CASE WHEN $2::boolean THEN COALESCE(pinned_at, now()) END WHERE id = $1', [id, pinned]);
    return toQuestion(await this.question(a, id));
  }

  async hideQuestion(principal: Principal | null, id: string) {
    const a = await this.moderateQuestion(principal, id);
    await this.db.query(`UPDATE event_questions SET status = 'hidden', pinned_at = NULL, moderated_by = $2, moderated_at = now() WHERE id = $1 AND status = 'visible'`, [id, a.userId]);
    return { ok: true as const };
  }

  async reportQuestion(principal: Principal | null, id: string, reason: string) {
    const a = await this.access.actor(principal);
    const m = await this.access.requireItem(a, 'question', id, 'read');
    if (!m.manager && (await this.question(a, id)).status !== 'visible') throw new AppError('NOT_FOUND', 'Not found.'); // hidden from them
    return this.report(a, 'event_question', id, reason);
  }

  // ---- polls -----------------------------------------------------------------------------------------------------

  private resultsVisible(p: PollRow, manager: boolean) {
    return manager || p.results_published_at !== null
      || (p.results_visibility === 'live' && p.status !== 'draft')
      || (p.results_visibility === 'after_close' && p.status === 'closed');
  }

  /** Counts come from poll_votes at read time (one row per voter), so concurrent votes never drift. */
  private async withResults(a: Actor, polls: PollRow[], manager: boolean) {
    if (!polls.length) return [];
    const ids = polls.map((p) => p.id);
    const [opts, mine] = await Promise.all([
      this.db.query<{ poll_id: string; id: string; label: string; votes: number }>(
        `SELECT o.poll_id, o.id, o.label, count(v.user_id)::int AS votes FROM poll_options o LEFT JOIN poll_votes v ON v.option_id = o.id
          WHERE o.poll_id = ANY($1::uuid[]) GROUP BY o.id ORDER BY o.position, o.id`, [ids]),
      this.db.query<{ poll_id: string; option_id: string }>('SELECT poll_id, option_id FROM poll_votes WHERE poll_id = ANY($1::uuid[]) AND user_id = $2', [ids, a.userId]),
    ]);
    return polls.map((p) => {
      const visible = this.resultsVisible(p, manager);
      const options = opts.rows.filter((o) => o.poll_id === p.id);
      return {
        id: p.id, eventId: p.event_id, question: p.question, status: p.status, resultsVisibility: p.results_visibility, resultsVisible: visible,
        totalVotes: visible ? options.reduce((n, o) => n + o.votes, 0) : null,
        options: options.map((o) => ({ id: o.id, label: o.label, votes: visible ? o.votes : null })),
        myOptionId: mine.rows.find((v) => v.poll_id === p.id)?.option_id ?? null,
        openedAt: iso(p.opened_at), closedAt: iso(p.closed_at), createdAt: p.created_at.toISOString(),
      };
    });
  }

  private async poll(a: Actor, id: string, manager: boolean) {
    const { rows } = await this.db.query<PollRow>(`SELECT ${POLL} FROM polls p WHERE p.id = $1`, [id]);
    return (await this.withResults(a, rows, manager))[0]!;
  }

  async createPoll(principal: Principal | null, eventId: string, b: Q<typeof s.CreatePollBody>) {
    const a = await this.access.actor(principal);
    await this.access.require(a, eventId, 'manage');
    const id = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO polls (event_id, question, status, results_visibility, created_by, opened_at)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $3 = 'open' THEN now() END) RETURNING id`,
        [eventId, b.question, b.open ? 'open' : 'draft', b.resultsVisibility, a.userId]);
      await tx.query(
        'INSERT INTO poll_options (poll_id, label, position) SELECT $1, label, pos - 1 FROM unnest($2::text[]) WITH ORDINALITY AS t(label, pos)',
        [rows[0]!.id, b.options]);
      return rows[0]!.id;
    });
    return this.poll(a, id, true);
  }

  async listPolls(principal: Principal | null, eventId: string, q: Q<typeof s.ListPollsQuery>) {
    const a = await this.access.actor(principal);
    const m = await this.access.require(a, eventId, 'read');
    const page = await keysetPage<PollRow>(this.db,
      `SELECT ${POLL}, p.created_at AS sk_ts FROM polls p WHERE p.event_id = $1 AND ($2::boolean OR p.status <> 'draft')`,
      [eventId, m.manager], q.cursor, q.limit);
    return { items: await this.withResults(a, page.items, m.manager), nextCursor: page.nextCursor };
  }

  private async transition(principal: Principal | null, id: string, sql: string, conflict: string) {
    const a = await this.access.actor(principal);
    await this.access.requireItem(a, 'poll', id, 'manage');
    const r = await this.db.query(sql, [id]);
    if (r.rowCount === 0) throw new AppError('CONFLICT', conflict);
    return this.poll(a, id, true);
  }

  openPoll(principal: Principal | null, id: string) {
    return this.transition(principal, id, `UPDATE polls SET status = 'open', opened_at = now() WHERE id = $1 AND status = 'draft'`,
      'Only a draft poll can be opened (closed polls are not reopened).');
  }

  closePoll(principal: Principal | null, id: string) {
    return this.transition(principal, id,
      `UPDATE polls SET status = 'closed', closed_at = COALESCE(closed_at, now()) WHERE id = $1 AND status IN ('open', 'closed')`,
      'A draft poll cannot be closed.');
  }

  publishPollResults(principal: Principal | null, id: string) {
    return this.transition(principal, id,
      `UPDATE polls SET results_published_at = COALESCE(results_published_at, now()) WHERE id = $1 AND status <> 'draft'`,
      'A draft poll has no results to publish.');
  }

  async vote(principal: Principal | null, pollId: string, optionId: string) {
    const a = await this.access.actor(principal);
    const m = await this.access.requireItem(a, 'poll', pollId, 'read');
    if (!m.registrant) throw new AppError('FORBIDDEN', 'Only registered participants can vote.');
    const { rows } = await this.db.query<{ status: string; valid: boolean }>(
      'SELECT p.status, EXISTS (SELECT 1 FROM poll_options o WHERE o.id = $2 AND o.poll_id = p.id) AS valid FROM polls p WHERE p.id = $1', [pollId, optionId]);
    if (rows[0]!.status === 'draft' && !m.manager) throw new AppError('NOT_FOUND', 'Not found.');
    if (rows[0]!.status !== 'open') throw new AppError('CONFLICT', 'This poll is not open.');
    if (!rows[0]!.valid) throw new AppError('VALIDATION_FAILED', 'That option does not belong to this poll.');
    // One row per (poll, voter): a second vote replaces the first; the poll must still be open when the row is written.
    const r = await this.db.query(
      `INSERT INTO poll_votes (poll_id, user_id, option_id) SELECT $1, $2, $3 FROM polls WHERE id = $1 AND status = 'open'
       ON CONFLICT (poll_id, user_id) DO UPDATE SET option_id = EXCLUDED.option_id, voted_at = now()`, [pollId, a.userId, optionId]);
    if (r.rowCount === 0) throw new AppError('CONFLICT', 'This poll is not open.');
    return this.poll(a, pollId, m.manager);
  }
}
