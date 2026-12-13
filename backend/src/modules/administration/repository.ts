import type { AUDIT_CATEGORIES } from '../../shared/types';

export interface AuditEntry {
  category: (typeof AUDIT_CATEGORIES)[number];
  action: string; // e.g. "user.suspended", "auth.login_failed"
  actorUserId?: string;
  actorDeviceId?: string;
  targetType?: string;
  targetId?: string;
  ip?: string;
  metadata?: Record<string, unknown>;
}

/** Append-only. The table rejects UPDATE/DELETE with a trigger; there is intentionally no update method. */
export interface AuditLog {
  append(entry: AuditEntry): Promise<void>;
}

export interface ReportRepository {
  create(input: { reporterId: string; targetType: string; targetId: string; reason: string }): Promise<{ id: string }>;
  resolve(id: string, resolvedBy: string, resolution: 'resolved' | 'dismissed', note?: string): Promise<void>;
}
