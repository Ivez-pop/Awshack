import { AppError, signTicketToken } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal } from '../../shared/types';
import type { EventItem, GateFlowStore, TicketItem } from '../../shared/aws/store';
import type { NewTicket, RegItem, RegistrationStore } from '../../shared/aws/registrations';
import type { UserDirectory } from '../../shared/aws/user-directory';
import type { ProfileStore } from '../../shared/aws/profiles';
import type { EventEligibility } from '../../shared/aws/store';
import { safeNotify } from '../../shared/notify';
import type { NotifyHook } from '../../shared/notify';
import type { KmsTicketSigner, TicketMailer } from './index';
import { GENERAL_TICKET_TYPE_ID } from './schemas';
import { eventDetails, eventView } from '../events/events-flow';
import type { RegisterForEventBody } from './schemas';
import type { z } from 'zod';

export interface RegistrationDeps {
  store: GateFlowStore;
  registrations: RegistrationStore;
  users: UserDirectory;
  signer: Pick<KmsTicketSigner, 'kid' | 'sign'>;
  mailer: TicketMailer;
  ticketTtlDays: number;
  /** Presigned link for a stored poster key (events-flow assetUrlFor). */
  assetUrl?: (key: string | null | undefined) => string | null;
  /** Department and year of study for eligibility checks. */
  profiles: Pick<ProfileStore, 'get'>;
  notify?: NotifyHook;
  now?: () => Date;
}

/** Operations added by the registration flow (kept apart from GATE_FLOW_OPERATION_IDS so the gate flow stays usable on its own). */
export const REGISTRATION_OPERATION_IDS = [
  'events.get', 'events.publish', 'ticketing.register', 'ticketing.listMine', 'ticketing.getRegistration',
  'ticketing.cancelRegistration', 'ticketing.listMyTickets', 'ticketing.getTicket',
  'ticketing.listForEvent', 'ticketing.listWaitlist', 'ticketing.resendTicketEmail',
] as const;

const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
const iso = (d: Date) => d.toISOString();

export function createRegistrationHandlers(d: RegistrationDeps): HandlerMap {
  const now = d.now ?? (() => new Date());
  const { store, registrations: regs } = d;

  /** shortcut: a gate is picked by hashing the ticket id over the event's gates (stable while the gate list is stable); the scanner does not enforce it. Upgrade when gates map to ticket types. */
  const pickGate = async (eventId: string, ticketId: string) => {
    const gates = (await store.listGates(eventId)).sort((a, b) => a.gateId.localeCompare(b.gateId));
    if (!gates.length) return null;
    return gates[parseInt(ticketId.slice(0, 8), 16) % gates.length]!;
  };
  const newTicket = (): NewTicket => ({ expiresAt: iso(new Date(now().getTime() + d.ticketTtlDays * 86_400_000)) });

  const regView = async (r: RegItem) => ({
    id: r.registrationId, eventId: r.eventId, ticketTypeId: r.ticketTypeId ?? GENERAL_TICKET_TYPE_ID, status: r.status,
    waitlistPosition: await regs.waitlistPosition(r), ticketId: r.status === 'confirmed' ? r.ticketId : null, createdAt: r.createdAt,
  });

  /** Signs (same payload format as CSV-imported tickets), stores the token, and emails it. A mail failure never undoes the registration; emailStatus records it. */
  async function sign(t: TicketItem): Promise<string> {
    if (t.qrToken) return t.qrToken;
    const qrToken = await signTicketToken({ v: 1, kid: d.signer.kid, tid: t.ticketId, eid: t.eventId, tt: t.ticketTypeId ?? 'general', exp: Math.floor(Date.parse(t.expiresAt) / 1000) }, d.signer.sign);
    await regs.setQrToken(t.eventId, t.ticketId, qrToken);
    return qrToken;
  }
  async function issue(t: TicketItem, eventTitle: string) {
    try {
      const gate = await pickGate(t.eventId, t.ticketId);
      if (gate) await regs.setHomeGate(t.eventId, t.ticketId, gate.gateId);
      const qrToken = await sign(t);
      await d.mailer.sendTicket({ to: t.email, ticketId: t.ticketId, eventTitle, qrToken, recipientName: t.name });
      await store.setEmailStatus(t.eventId, t.ticketId, 'sent');
    } catch (err) {
      const e = err as { name?: string; message?: string };
      console.error(JSON.stringify({ msg: 'ticket issue/email failed', ticketId: t.ticketId, errorName: e.name, errorMessage: e.message }));
      await store.setEmailStatus(t.eventId, t.ticketId, 'failed').catch(() => undefined);
    }
  }

  /** The registrant, the event's owner, or an admin. Anyone else gets 404 so ids cannot be probed. */
  async function load(p: Principal | null, registrationId: string) {
    const u = user(p);
    const reg = await regs.getById(registrationId);
    const event = reg ? await store.getEvent(reg.eventId) : null;
    if (!reg || !event || !(reg.userId === u.userId || event.ownerSub === u.userId || u.roles.includes('admin'))) throw new AppError('NOT_FOUND', 'Registration not found.');
    return { u, reg, event };
  }

  const register: Handler = async ({ principal, params, body }) => {
    const u = user(principal);
    const b = body as z.infer<typeof RegisterForEventBody>;
    const event = await store.getEvent(params.eventId!);
    if (!event || event.status !== 'published') throw new AppError('NOT_FOUND', 'Event not found.');
    // Events with ticket types need one picked (a single type is picked for you); events without accept only the implicit general type.
    const types = event.ticketTypes ?? [];
    const ticketType = types.length ? (b.ticketTypeId ? types.find((t) => t.id === b.ticketTypeId) : types.length === 1 ? types[0] : undefined) : undefined;
    if (types.length && !ticketType) throw new AppError('UNPROCESSABLE', b.ticketTypeId ? 'Unknown ticket type.' : 'Choose a ticket type.');
    if (!types.length && b.ticketTypeId && b.ticketTypeId !== GENERAL_TICKET_TYPE_ID) throw new AppError('UNPROCESSABLE', 'Unknown ticket type.');
    const at = now();
    if (event.registrationOpensAt && Date.parse(event.registrationOpensAt) > at.getTime()) throw new AppError('CONFLICT', 'Registration has not opened yet.');
    if (event.registrationClosesAt && Date.parse(event.registrationClosesAt) <= at.getTime()) throw new AppError('CONFLICT', 'Registration has closed.');
    const rules = [event.eligibility, ticketType?.eligibility].filter((x): x is EventEligibility => !!x && !!(x.departments?.length || x.yearsOfStudy?.length));
    if (rules.length) {
      const p = await d.profiles.get(u.userId);
      for (const r of rules) {
        if (r.departments?.length && !r.departments.some((x) => x.toLowerCase() === p.department?.toLowerCase())) {
          throw new AppError('UNPROCESSABLE', p.department ? `Open to ${r.departments.join(', ')} only.` : 'Add your department to your profile to register.');
        }
        if (r.yearsOfStudy?.length && !(p.yearOfStudy && r.yearsOfStudy.includes(p.yearOfStudy))) {
          throw new AppError('UNPROCESSABLE', p.yearOfStudy ? `Open to year ${r.yearsOfStudy.join(', ')} students only.` : 'Add your year of study to your profile to register.');
        }
      }
    }
    const me = await d.users.lookup(u.userId); // identity: the verified token's sub only
    const r = await regs.register({ event, userId: u.userId, email: me.email, name: me.name, at, ticket: newTicket(), ...(ticketType ? { ticketType } : {}) });
    if (r.kind === 'email_taken') throw new AppError('CONFLICT', 'This email already holds a ticket for this event.');
    if (r.kind === 'type_full') throw new AppError('CONFLICT', `${ticketType!.name} tickets are sold out. Choose another ticket type.`);
    if (r.kind === 'confirmed') await issue(r.ticket, event.title);
    if (r.kind === 'confirmed' || r.kind === 'waitlisted') await safeNotify(d.notify, { kind: 'registered', event, userId: u.userId, status: r.kind });
    return regView(r.reg);
  };

  const cancel: Handler = async ({ principal, params }) => {
    const { u, event } = await load(principal, params.registrationId!);
    const r = await regs.cancel(params.registrationId!, u.userId, now(), newTicket);
    if (!r) throw new AppError('NOT_FOUND', 'Registration not found.');
    if (r.kind === 'attended') throw new AppError('CONFLICT', 'This ticket has already been used to enter.');
    if (r.promoted) {
      await issue(r.promoted.ticket, event.title);
      await safeNotify(d.notify, { kind: 'promoted', event, userId: r.promoted.reg.userId });
    }
    return regView(r.reg);
  };

  const ticketView = async (t: TicketItem, regId: string) => {
    const [event, qrToken] = await Promise.all([store.getEvent(t.eventId), sign(t)]);
    let gateId = t.homeGateId ?? null;
    if (!gateId) { gateId = (await pickGate(t.eventId, t.ticketId))?.gateId ?? null; if (gateId) await regs.setHomeGate(t.eventId, t.ticketId, gateId); }
    const gate = gateId ? await store.getGate(t.eventId, gateId) : null;
    return {
      id: t.ticketId, eventId: t.eventId, registrationId: regId, ticketTypeId: t.ticketTypeId ?? GENERAL_TICKET_TYPE_ID, status: t.revoked ? 'revoked' : 'valid',
      expiresAt: t.expiresAt, qrToken, eventTitle: event?.title, homeGate: gate ? { id: gate.gateId, name: gate.name } : null,
    };
  };

  return {
    'events.get': async ({ principal, params }) => {
      const e = await store.getEvent(params.eventId!);
      const manager = principal?.kind === 'user' && (principal.userId === e?.ownerSub || principal.roles.includes('admin'));
      if (!e || (e.status !== 'published' && !manager)) throw new AppError('NOT_FOUND', 'Event not found.');
      return { ...eventView(e, d.assetUrl), ...eventDetails(e), ...(manager ? { facultyIds: e.facultyIds ?? [] } : {}) };
    },
    // approved -> published; drafts go through events.submitForApproval and an admin decision first
    'events.publish': async ({ params }) => {
      const r = await store.publishEvent(params.eventId!);
      if (!r) throw new AppError('NOT_FOUND', 'Event not found.');
      if (!r.changed && r.event.status !== 'published') throw new AppError('CONFLICT', r.event.status === 'draft' ? 'Submit the event for admin approval before publishing.' : `Event is ${r.event.status} and cannot be published.`);
      if (r.changed) await safeNotify(d.notify, { kind: 'event_published', event: r.event });
      return eventView(r.event, d.assetUrl);
    },
    'ticketing.register': register,
    'ticketing.listForEvent': async ({ params, query }) => {
      const status = (query as { status?: RegItem['status'] }).status;
      const all = (await regs.listForEvent(params.eventId!)).filter((r) => !status || r.status === status);
      return { items: await Promise.all(all.map(regView)), nextCursor: null };
    },
    'ticketing.listWaitlist': async ({ params }) => {
      const waiting = await regs.listWaitlist(params.eventId!);
      return { items: waiting.map((r, i) => ({ id: r.registrationId, eventId: r.eventId, ticketTypeId: r.ticketTypeId ?? GENERAL_TICKET_TYPE_ID, status: r.status, waitlistPosition: i + 1, ticketId: null, createdAt: r.createdAt })), nextCursor: null };
    },
    /** The holder re-sends their own ticket; the event's organiser or an admin can re-send anyone's. */
    'ticketing.resendTicketEmail': async ({ principal, params }) => {
      const u = user(principal);
      const eventId = await store.getTicketEventId(params.ticketId!);
      const t = eventId ? await regs.getTicket(eventId, params.ticketId!) : null;
      const event = eventId ? await store.getEvent(eventId) : null;
      if (!t || !event || !(t.userId === u.userId || event.ownerSub === u.userId || u.roles.includes('admin'))) throw new AppError('NOT_FOUND', 'Ticket not found.');
      if (t.revoked) throw new AppError('CONFLICT', 'This ticket was revoked.');
      await issue(t, event.title);
      if ((await regs.getTicket(t.eventId, t.ticketId))?.emailStatus === 'failed') throw new AppError('INTERNAL', 'The email could not be sent. Try again later.');
      return { ok: true };
    },
    'ticketing.listMine': async ({ principal }) => ({ items: await Promise.all((await regs.listMine(user(principal).userId)).map(regView)), nextCursor: null }),
    'ticketing.getRegistration': async ({ principal, params }) => regView((await load(principal, params.registrationId!)).reg),
    'ticketing.cancelRegistration': cancel,
    'ticketing.listMyTickets': async ({ principal }) => {
      const mine = (await regs.listMine(user(principal).userId)).filter((r) => r.status === 'confirmed' && r.ticketId);
      const tickets = await Promise.all(mine.map(async (r) => { const t = await regs.getTicket(r.eventId, r.ticketId!); return t ? ticketView(t, r.registrationId) : null; }));
      return { items: tickets.filter((t) => t !== null), nextCursor: null };
    },
    'ticketing.getTicket': async ({ principal, params }) => {
      const u = user(principal);
      const eventId = await store.getTicketEventId(params.ticketId!);
      const t = eventId ? await regs.getTicket(eventId, params.ticketId!) : null;
      const event = eventId ? await store.getEvent(eventId) : null;
      if (!t?.registrationId || !event || !(t.userId === u.userId || event.ownerSub === u.userId)) throw new AppError('NOT_FOUND', 'Ticket not found.');
      return ticketView(t, t.registrationId);
    },
  };
}
