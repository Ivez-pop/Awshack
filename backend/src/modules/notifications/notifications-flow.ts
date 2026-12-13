import type { z } from 'zod';
import { AppError } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal } from '../../shared/types';
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS } from '../../shared/types';
import type { AdminStore } from '../../shared/aws/admin';
import type { AnnouncementItem, MessageItem, NotificationStore, PollItem, QuestionItem } from '../../shared/aws/notifications';
import type { RegistrationStore } from '../../shared/aws/registrations';
import type { EventItem, GateFlowStore } from '../../shared/aws/store';
import type { UserDirectory } from '../../shared/aws/user-directory';
import { enabled } from './notifier';
import type { Notifier } from './notifier';
import type * as v from './schemas';

type Body<T extends z.ZodType> = z.infer<T>;

export interface NotificationsDeps {
  store: NotificationStore;
  events: Pick<GateFlowStore, 'getEvent'>;
  registrations: Pick<RegistrationStore, 'listMine'>;
  users: Pick<UserDirectory, 'lookup'>;
  notifier: Notifier;
  admin: Pick<AdminStore, 'createReport'>;
  now?: () => Date;
}

/** chatConnect (WebSocket) is not implemented: the web polls the REST fallbacks instead. */
export const NOTIFICATIONS_OPERATION_IDS = [
  'notifications.createAnnouncement', 'notifications.listAnnouncements', 'notifications.pinAnnouncement', 'notifications.unpinAnnouncement',
  'notifications.list', 'notifications.markRead', 'notifications.markAllRead', 'notifications.getPreferences', 'notifications.putPreferences',
  'notifications.listMessages', 'notifications.postMessage', 'notifications.reportMessage', 'notifications.hideMessage', 'notifications.muteUser',
  'notifications.listQuestions', 'notifications.askQuestion', 'notifications.upvoteQuestion', 'notifications.answerQuestion',
  'notifications.createPoll', 'notifications.listPolls', 'notifications.vote', 'notifications.closePoll',
] as const;

const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
const announcementView = (a: AnnouncementItem) => ({ id: a.id, eventId: a.eventId, title: a.title, body: a.body, pinned: a.pinned, createdAt: a.createdAt });
const messageView = (m: MessageItem) => ({ id: m.id, eventId: m.eventId, userId: m.userId, displayName: m.displayName, body: m.body, status: m.status, createdAt: m.createdAt });
const questionView = (q: QuestionItem) => ({ id: q.id, body: q.body, upvotes: q.upvotes, answer: q.answer, createdAt: q.createdAt });
const pollView = (p: PollItem) => ({ id: p.id, question: p.question, status: p.status, options: p.options });

export function createNotificationHandlers(d: NotificationsDeps): HandlerMap {
  const now = () => (d.now ?? (() => new Date()))().toISOString();
  const { store } = d;

  async function eventOf(eventId: string): Promise<EventItem> {
    const e = await d.events.getEvent(eventId);
    if (!e) throw new AppError('NOT_FOUND', 'Event not found.');
    return e;
  }
  const manages = (e: EventItem, p: Extract<Principal, { kind: 'user' }>) => e.ownerSub === p.userId || p.roles.includes('admin');
  /** Organiser actions on id-addressed items: the route only checks the role, so the event's ownership is checked here (404 for others). */
  async function managed(p: Principal | null, eventId: string) {
    const u = user(p);
    const e = await eventOf(eventId);
    if (!manages(e, u)) throw new AppError('NOT_FOUND', 'Not found.');
    return { u, e };
  }
  /** Room members: the organiser, admins, and attendees with a live registration. Others get 404 so rooms cannot be probed. */
  async function member(p: Principal | null, eventId: string) {
    const u = user(p);
    const e = await eventOf(eventId);
    if (manages(e, u)) return { u, e, manager: true };
    const reg = (await d.registrations.listMine(u.userId)).find((r) => r.eventId === eventId && r.status === 'confirmed');
    if (!reg) throw new AppError('NOT_FOUND', 'Only registered attendees can join this event room.');
    return { u, e, manager: false };
  }

  const createAnnouncement: Handler = async ({ principal, params, body }) => {
    const { u, e } = await managed(principal, params.eventId!);
    const b = body as Body<typeof v.CreateAnnouncementBody>;
    const a = await store.createAnnouncement({ eventId: e.eventId, title: b.title, body: b.body, createdAt: now(), createdBy: u.userId });
    if (b.notifyRegistrants) {
      const aud = await d.notifier.audience(e);
      const n = { category: 'announcement' as const, title: `${e.title}: ${b.title}`, body: b.body, eventId: e.eventId };
      await d.notifier.send(aud.userIds, n);
      await d.notifier.email([], n, aud.importedEmails);
    }
    return announcementView(a);
  };

  const pin = (pinned: boolean): Handler => async ({ principal, params }) => {
    const a = await store.getAnnouncement(params.announcementId!);
    if (!a) throw new AppError('NOT_FOUND', 'Announcement not found.');
    await managed(principal, a.eventId);
    return announcementView((await store.setPinned(params.announcementId!, pinned))!);
  };

  const preferences = async (userId: string) => {
    const saved = await store.getPreferences(userId);
    return { preferences: NOTIFICATION_CATEGORIES.flatMap((category) => NOTIFICATION_CHANNELS.map((channel) => ({ category, channel, enabled: enabled(saved, category, channel) }))) };
  };

  return {
    'notifications.createAnnouncement': createAnnouncement,
    'notifications.listAnnouncements': async ({ principal, params }) => {
      const e = await eventOf(params.eventId!);
      if (e.status !== 'published' && e.status !== 'completed' && !(principal?.kind === 'user' && manages(e, principal))) throw new AppError('NOT_FOUND', 'Event not found.');
      return { items: (await store.listAnnouncements(e.eventId)).map(announcementView), nextCursor: null };
    },
    'notifications.pinAnnouncement': pin(true),
    'notifications.unpinAnnouncement': pin(false),

    'notifications.list': async ({ principal, query }) => {
      const q = query as Body<typeof v.ListNotificationsQuery>;
      const rows = await store.listNotifications(user(principal).userId, q.unreadOnly ? 500 : q.limit);
      const items = (q.unreadOnly ? rows.filter((n) => !n.readAt) : rows).slice(0, q.limit);
      return { items: items.map(({ userId: _u, ...n }) => n), nextCursor: null };
    },
    'notifications.markRead': async ({ principal, params }) => {
      if (!(await store.markRead(user(principal).userId, params.notificationId!, now()))) throw new AppError('NOT_FOUND', 'Notification not found.');
      return { ok: true };
    },
    'notifications.markAllRead': async ({ principal }) => { await store.markAllRead(user(principal).userId, now()); return { ok: true }; },
    'notifications.getPreferences': async ({ principal }) => preferences(user(principal).userId),
    'notifications.putPreferences': async ({ principal, body }) => {
      const u = user(principal);
      await store.putPreferences(u.userId, (body as Body<typeof v.NotificationPreferencesSchema>).preferences);
      return preferences(u.userId);
    },

    'notifications.listMessages': async ({ principal, params, query }) => {
      const { manager } = await member(principal, params.eventId!);
      const q = query as Body<typeof v.ListMessagesQuery>;
      const rows = await store.listMessages(params.eventId!, q.limit, q.before);
      return { items: rows.filter((m) => manager || m.status === 'visible').map(messageView), nextCursor: null };
    },
    'notifications.postMessage': async ({ principal, params, body }) => {
      const { u, e, manager } = await member(principal, params.eventId!);
      const until = manager ? null : await store.mutedUntil(e.eventId, u.userId);
      if (until && until > now()) throw new AppError('FORBIDDEN', `You are muted in this room until ${new Date(until).toLocaleString()}.`);
      const me = await d.users.lookup(u.userId);
      return messageView(await store.postMessage({ eventId: e.eventId, userId: u.userId, displayName: me.name, body: (body as Body<typeof v.PostMessageBody>).body, createdAt: now() }));
    },
    'notifications.reportMessage': async ({ principal, params, body }) => {
      const m = await store.getMessage(params.messageId!);
      if (!m) throw new AppError('NOT_FOUND', 'Message not found.');
      const { u } = await member(principal, m.eventId);
      await d.admin.createReport({ targetType: 'chat_message', targetId: m.item.id, reason: (body as Body<typeof v.ReportBody>).reason, reporterId: u.userId, at: now() });
      return { ok: true };
    },
    'notifications.hideMessage': async ({ principal, params }) => {
      const m = await store.getMessage(params.messageId!);
      if (!m) throw new AppError('NOT_FOUND', 'Message not found.');
      const { e } = await managed(principal, m.eventId);
      await store.hideMessage(m.item.id);
      await d.notifier.send([m.item.userId], { category: 'moderation', title: `A message was hidden in ${e.title}`, body: `Your message "${m.item.body.slice(0, 80)}" was hidden by the organiser.`, eventId: e.eventId });
      return { ok: true };
    },
    'notifications.muteUser': async ({ principal, params, body }) => {
      await managed(principal, params.eventId!);
      const b = body as Body<typeof v.MuteUserBody>;
      await store.mute(params.eventId!, b.userId, new Date(Date.parse(now()) + b.minutes * 60_000).toISOString());
      return { ok: true };
    },

    'notifications.listQuestions': async ({ principal, params }) => {
      await member(principal, params.eventId!);
      return { items: (await store.listQuestions(params.eventId!)).map(questionView), nextCursor: null };
    },
    'notifications.askQuestion': async ({ principal, params, body }) => {
      const { u, e } = await member(principal, params.eventId!);
      return questionView(await store.ask({ eventId: e.eventId, askedBy: u.userId, body: (body as Body<typeof v.AskQuestionBody>).body, createdAt: now() }));
    },
    'notifications.upvoteQuestion': async ({ principal, params }) => {
      const q = await store.getQuestion(params.questionId!);
      if (!q) throw new AppError('NOT_FOUND', 'Question not found.');
      const { u } = await member(principal, q.eventId);
      return questionView((await store.upvote(q.item.id, u.userId))!);
    },
    'notifications.answerQuestion': async ({ principal, params, body }) => {
      const q = await store.getQuestion(params.questionId!);
      if (!q) throw new AppError('NOT_FOUND', 'Question not found.');
      const { e } = await managed(principal, q.eventId);
      const answered = (await store.answer(q.item.id, (body as Body<typeof v.AnswerQuestionBody>).answer))!;
      await d.notifier.send([q.item.askedBy], { category: 'announcement', title: `Your question was answered: ${e.title}`, body: answered.answer!, eventId: e.eventId });
      return questionView(answered);
    },

    'notifications.createPoll': async ({ principal, params, body }) => {
      const { e } = await managed(principal, params.eventId!);
      const b = body as Body<typeof v.CreatePollBody>;
      return pollView(await store.createPoll({ eventId: e.eventId, question: b.question, options: b.options.map((label) => ({ id: crypto.randomUUID(), label, votes: 0 })), createdAt: now() }));
    },
    'notifications.listPolls': async ({ principal, params }) => {
      await member(principal, params.eventId!);
      return { items: (await store.listPolls(params.eventId!)).map(pollView), nextCursor: null };
    },
    'notifications.vote': async ({ principal, params, body }) => {
      const p = await store.getPoll(params.pollId!);
      if (!p) throw new AppError('NOT_FOUND', 'Poll not found.');
      const { u } = await member(principal, p.eventId);
      const r = (await store.vote(p.item.id, u.userId, (body as Body<typeof v.VoteBody>).optionId))!;
      if (r.outcome === 'bad_option') throw new AppError('UNPROCESSABLE', 'That option is not part of this poll.');
      if (r.outcome === 'closed') throw new AppError('CONFLICT', 'This poll is closed.');
      if (r.outcome === 'already') throw new AppError('CONFLICT', 'You already voted in this poll.');
      return pollView(r.poll);
    },
    'notifications.closePoll': async ({ principal, params }) => {
      const p = await store.getPoll(params.pollId!);
      if (!p) throw new AppError('NOT_FOUND', 'Poll not found.');
      await managed(principal, p.eventId);
      return pollView((await store.closePoll(p.item.id))!);
    },
  };
}
