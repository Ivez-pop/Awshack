export interface NotificationRepository {
  create(input: { userId: string; category: string; title: string; body: string; eventId?: string }): Promise<{ id: string }>;
  listForUser(userId: string, opts: { unreadOnly?: boolean; limit: number; cursor?: string }): Promise<unknown[]>;
  markRead(userId: string, ids: string[] | 'all'): Promise<void>;
  /** Used for deliverability tracking and idempotent retries: one row per (notification, channel). */
  recordDelivery(notificationId: string, channel: 'email' | 'in_app', status: 'sent' | 'failed', providerMessageId?: string): Promise<void>;
  isEnabled(userId: string, category: string, channel: 'email' | 'in_app'): Promise<boolean>;
}

export interface ChatRepository {
  appendMessage(input: { eventId: string; userId: string; body: string }): Promise<{ id: string }>;
  hide(messageId: string, by: string): Promise<void>;
  isMuted(eventId: string, userId: string): Promise<boolean>;
}
