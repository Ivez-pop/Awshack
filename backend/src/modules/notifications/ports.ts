/** Planned adapter: Amazon SES. Bounces/complaints must feed back into notification_deliveries. */
export interface EmailSender {
  send(input: { to: string; subject: string; text: string; html?: string }): Promise<{ providerMessageId: string }>;
}

/**
 * Real-time fan-out for live rooms. Planned adapter: API Gateway WebSocket or an in-process hub on the
 * API container (see docs/architecture/AWS_ARCHITECTURE.md for the trade-off).
 */
export interface RealtimeHub {
  publish(channel: `event:${string}`, frame: { type: string; payload: unknown }): Promise<void>;
}
