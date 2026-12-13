import { describe, expect, it } from 'vitest';
import { notifications } from '@cep/validation';

describe('notification contracts', () => {
  it('polls need at least two options', () => {
    expect(notifications.CreatePollBody.safeParse({ question: 'Best slot?', options: ['A'] }).success).toBe(false);
    expect(notifications.CreatePollBody.safeParse({ question: 'Best slot?', options: ['A', 'B'] }).success).toBe(true);
  });
  it('chat messages are length-limited and not blank', () => {
    expect(notifications.PostMessageBody.safeParse({ body: '   ' }).success).toBe(false);
    expect(notifications.PostMessageBody.safeParse({ body: 'x'.repeat(1001) }).success).toBe(false);
  });
});
