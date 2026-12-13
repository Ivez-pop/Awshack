import { randomUUID } from 'node:crypto';
import type { FollowItem, LogoUploadItem, OrganizerEventItem, OrganizerItem, VerificationItem } from '../../../src/shared/aws/organizer-store';
import { OrganizerStore } from '../../../src/shared/aws/organizer-store';

/** In-memory stand-in for OrganizerStore (same public methods and results). Transaction atomicity is not modelled; the rules are. */
export class MemoryOrganizerStore {
  orgs = new Map<string, OrganizerItem>();
  follows = new Map<string, FollowItem>(); // `${org}|${user}`
  events: { organizerId: string; kind: 'gain' | 'loss'; at: string }[] = [];
  uploads = new Map<string, LogoUploadItem>();
  indexed = new Map<string, OrganizerEventItem & { organizerId: string }>();
  verifications = new Map<string, VerificationItem>();

  async create(o: Pick<OrganizerItem, 'slug' | 'name' | 'description' | 'societyInfo' | 'ownerSub'>) {
    if ([...this.orgs.values()].some((x) => x.slug === o.slug)) return null;
    const item: OrganizerItem = { ...o, id: randomUUID(), logoKey: null, verificationStatus: 'unverified', followerCount: 0, createdAt: new Date().toISOString() };
    this.orgs.set(item.id, item);
    return item;
  }
  async getOrganizer(id: string) { return this.orgs.get(id) ?? null; }
  async getMany(ids: string[]) { return ids.map((i) => this.orgs.get(i)).filter((o): o is OrganizerItem => !!o); }
  async listAll() { return [...this.orgs.values()]; }
  async listOwned(sub: string) { return [...this.orgs.values()].filter((o) => o.ownerSub === sub); }
  async update(id: string, patch: Partial<OrganizerItem>) {
    const o = this.orgs.get(id);
    if (!o) return null;
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) (o as unknown as Record<string, unknown>)[k] = v;
    return o;
  }
  async putLogoUpload(u: LogoUploadItem) { this.uploads.set(`${u.organizerId}|${u.uploadId}`, u); }
  async getLogoUpload(o: string, id: string) { return this.uploads.get(`${o}|${id}`) ?? null; }

  async follow(organizerId: string, u: { userId: string; displayName: string }, at: string) {
    const o = this.orgs.get(organizerId);
    if (!o) return 'missing' as const;
    const key = `${organizerId}|${u.userId}`;
    const existing = this.follows.get(key);
    if (existing) return { follow: existing, created: false };
    const f: FollowItem = { organizerId, userId: u.userId, displayName: u.displayName, followedAt: at, notifyEmail: true, notifyInApp: true };
    this.follows.set(key, f);
    o.followerCount++;
    this.events.push({ organizerId, kind: 'gain', at });
    return { follow: f, created: true };
  }
  async getFollow(o: string, u: string) { return this.follows.get(`${o}|${u}`) ?? null; }
  async unfollow(o: string, u: string, at: string) {
    if (!this.follows.delete(`${o}|${u}`)) return { removed: false };
    this.orgs.get(o)!.followerCount--;
    this.events.push({ organizerId: o, kind: 'loss', at });
    return { removed: true };
  }
  async setPreferences(o: string, u: string, p: { notifyEmail?: boolean; notifyInApp?: boolean }) {
    const f = this.follows.get(`${o}|${u}`);
    if (!f) return null;
    if (p.notifyEmail !== undefined) f.notifyEmail = p.notifyEmail;
    if (p.notifyInApp !== undefined) f.notifyInApp = p.notifyInApp;
    return f;
  }
  async listFollowers(o: string) { return [...this.follows.values()].filter((f) => f.organizerId === o); }
  async listFollowing(u: string) { return [...this.follows.values()].filter((f) => f.userId === u); }
  async followerEvents(o: string, since: string) {
    const rows = this.events.filter((e) => e.organizerId === o && e.at >= since);
    return { gained: rows.filter((r) => r.kind === 'gain').length, lost: rows.filter((r) => r.kind === 'loss').length };
  }

  async indexEvent(organizerId: string, e: OrganizerEventItem) { this.indexed.set(e.eventId, { ...e, organizerId }); }
  async listIndexedEvents(o: string) { return [...this.indexed.values()].filter((e) => e.organizerId === o); }

  async requestVerification(o: OrganizerItem, r: { requestedBy: string; note?: string; evidenceUploadId?: string }, at: string) {
    if (o.verificationStatus === 'verified') return 'verified' as const;
    if (o.verificationStatus === 'pending') return 'already_pending' as const;
    const v: VerificationItem = { id: randomUUID(), organizerId: o.id, organizerName: o.name, submittedAt: at, status: 'pending', ...r };
    this.verifications.set(v.id, v);
    o.verificationStatus = 'pending';
    return 'created' as const;
  }
  async listPendingVerifications() { return [...this.verifications.values()].filter((v) => v.status === 'pending'); }
  async decideVerification(id: string, d: { approve: boolean; by: string; note?: string; at: string }) {
    const v = this.verifications.get(id);
    if (!v) return 'unknown' as const;
    if (v.status !== 'pending') return 'already_decided' as const;
    Object.assign(v, { status: d.approve ? 'approved' : 'rejected', decidedAt: d.at, decidedBy: d.by, decisionNote: d.note });
    this.orgs.get(v.organizerId)!.verificationStatus = d.approve ? 'verified' : 'rejected';
    return 'ok' as const;
  }
  asStore() { return this as unknown as OrganizerStore; }
}
