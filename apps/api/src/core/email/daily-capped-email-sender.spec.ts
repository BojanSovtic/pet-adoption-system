import { describe, expect, it, vi } from 'vitest';

import { createDailyCappedEmailSender } from './daily-capped-email-sender';
import type { EmailSender } from './email-sender';

const message = {
  to: 'milo@example.com',
  subject: 'Hello',
  text: 'Hello Milo',
  html: '<p>Hello Milo</p>',
};

const setUp = (limit: number) => {
  const send = vi.fn<EmailSender['send']>(async () => ({ id: 'id' }));
  const clock = { now: Date.parse('2026-12-01T23:00:00Z') };
  const capped = createDailyCappedEmailSender(
    { send },
    { limit, now: () => clock.now },
  );

  return { send, clock, capped };
};

describe('createDailyCappedEmailSender', () => {
  it('passes emails on up to the limit, then refuses them', async () => {
    const { send, capped } = setUp(2);

    expect(await capped.send(message)).toEqual({ id: 'id' });
    await capped.send(message);

    await expect(capped.send(message)).rejects.toMatchObject({
      name: 'EmailDeliveryError',
      failure: 'daily-cap',
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(message);
  });

  it('starts again on the next UTC day', async () => {
    const { clock, capped } = setUp(1);

    await capped.send(message);
    clock.now = Date.parse('2026-12-01T23:59:59Z');
    await expect(capped.send(message)).rejects.toThrow();

    clock.now = Date.parse('2026-12-02T00:00:00Z');
    expect(await capped.send(message)).toEqual({ id: 'id' });
  });

  it('counts failed attempts', async () => {
    const { send, capped } = setUp(1);
    send.mockRejectedValueOnce(new Error('provider down'));

    await expect(capped.send(message)).rejects.toThrow('provider down');
    await expect(capped.send(message)).rejects.toMatchObject({
      failure: 'daily-cap',
    });
  });

  it("can't be passed by concurrent sends", async () => {
    const { send, capped } = setUp(3);

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => capped.send(message)),
    );

    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      3,
    );
    expect(send).toHaveBeenCalledTimes(3);
  });
});
