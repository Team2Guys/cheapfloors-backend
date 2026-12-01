import {
  ABANDONED_AFTER_MS,
  CheckoutRow,
  customerKey,
  PaidRow,
  planAbandonedAlerts,
} from './abandoned-checkouts.lib';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const MIN = 60 * 1000;
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MIN);

const row = (
  orderId: string,
  minutesAgo: number,
  overrides: Partial<CheckoutRow> = {},
): CheckoutRow => ({
  orderId,
  email: 'buyer@example.com',
  phone: '+971501234567',
  checkoutDate: ago(minutesAgo),
  checkout: true,
  paymentStatus: false,
  isfreesample: false,
  ...overrides,
});

const paidRow = (
  minutesAgo: number,
  overrides: Partial<PaidRow> = {},
): PaidRow => ({
  orderId: 'CF-PAID',
  email: 'buyer@example.com',
  phone: '+971501234567',
  checkoutDate: ago(minutesAgo),
  transactionDate: ago(minutesAgo),
  ...overrides,
});

describe('planAbandonedAlerts', () => {
  it('emails a checkout left unpaid for over 30 minutes', () => {
    const plan = planAbandonedAlerts([row('ORD1', 90)], [], new Set(), NOW);
    expect(plan.toSend.map((c) => c.orderId)).toEqual(['ORD1']);
    expect(plan.toSend[0].attempts).toBe(1);
  });

  it('waits while the last attempt is under 30 minutes old', () => {
    expect(ABANDONED_AFTER_MS).toBe(30 * MIN);
    const plan = planAbandonedAlerts([row('ORD1', 29)], [], new Set(), NOW);
    expect(plan.toSend).toEqual([]);
    expect(plan.waiting).toBe(1);
  });

  it('emails once the last attempt is 30 minutes old', () => {
    const plan = planAbandonedAlerts([row('ORD1', 30)], [], new Set(), NOW);
    expect(plan.toSend.map((c) => c.orderId)).toEqual(['ORD1']);
  });

  it("groups one customer's attempts into one email listing all of them", () => {
    const plan = planAbandonedAlerts(
      [row('ORD2', 120), row('ORD1', 600)],
      [],
      new Set(),
      NOW,
    );
    expect(plan.toSend).toHaveLength(1);
    expect(plan.toSend[0].orderId).toBe('ORD2');
    expect(plan.toSend[0].attemptRows.map((r) => r.orderId)).toEqual([
      'ORD1',
      'ORD2',
    ]);
  });

  it('keeps waiting when the customer tried again within 30 minutes', () => {
    const plan = planAbandonedAlerts(
      [row('ORD1', 180), row('ORD2', 15)],
      [],
      new Set(),
      NOW,
    );
    expect(plan.toSend).toEqual([]);
    expect(plan.waiting).toBe(1);
  });

  it('leaves out a customer who paid afterwards, or just before (double click)', () => {
    expect(
      planAbandonedAlerts([row('ORD1', 180)], [paidRow(170)], new Set(), NOW)
        .toSend,
    ).toEqual([]);
    expect(
      planAbandonedAlerts([row('ORD1', 180)], [paidRow(190)], new Set(), NOW)
        .toSend,
    ).toEqual([]);
  });

  it('still emails when the only payment was well before the attempt', () => {
    const plan = planAbandonedAlerts(
      [row('ORD1', 180)],
      [paidRow(600)],
      new Set(),
      NOW,
    );
    expect(plan.toSend.map((c) => c.orderId)).toEqual(['ORD1']);
  });

  it('ignores paid rows, rows that never reached checkout and old free samples', () => {
    const plan = planAbandonedAlerts(
      [
        row('ORD1', 90, { paymentStatus: true }),
        row('ORD2', 90, { checkout: false, email: 'b@example.com' }),
        row('12345', 90, { isfreesample: true, email: 'c@example.com' }),
      ],
      [],
      new Set(),
      NOW,
    );
    expect(plan.toSend).toEqual([]);
  });

  it('emails a current free sample checkout (it pays shipping through CCAvenue)', () => {
    const plan = planAbandonedAlerts(
      [row('ORD-FS1', 90, { isfreesample: true })],
      [],
      new Set(),
      NOW,
    );
    expect(plan.toSend.map((c) => c.orderId)).toEqual(['ORD-FS1']);
  });

  it('records a retry of an already emailed checkout without a second email', () => {
    const plan = planAbandonedAlerts(
      [row('ORD1', 300), row('ORD2', 90)],
      [],
      new Set(['ORD1']),
      NOW,
    );
    expect(plan.toSend).toEqual([]);
    expect(plan.alreadyCovered).toEqual(['ORD2']);
  });

  it('emails different customers separately, oldest first', () => {
    const plan = planAbandonedAlerts(
      [
        row('ORD3', 70, { email: 'third@example.com' }),
        row('ORD1', 200, { email: 'first@example.com' }),
        row('ORD2', 100, { email: 'second@example.com' }),
      ],
      [],
      new Set(),
      NOW,
    );
    expect(plan.toSend.map((c) => c.orderId)).toEqual(['ORD1', 'ORD2', 'ORD3']);
  });
});

describe('customerKey', () => {
  it('uses the email, then the phone digits, then the order', () => {
    expect(customerKey({ orderId: 'A', email: ' X@Y.com ', phone: '1' })).toBe(
      'email:x@y.com',
    );
    expect(customerKey({ orderId: 'A', email: '', phone: '+971 50' })).toBe(
      'phone:97150',
    );
    expect(customerKey({ orderId: 'A', email: null, phone: null })).toBe(
      'order:A',
    );
  });
});
