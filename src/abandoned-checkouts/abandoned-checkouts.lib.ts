/**
 * Which unpaid checkouts to email the order team about. Pure, so the rules
 * can be unit tested; AbandonedCheckoutsService does the database reads and
 * the sending.
 *
 * The grouping follows the dashboard's Abandoned Orders page
 * (cheapfloor-frontend src/utils/abandoned-orders.ts), so each email matches
 * one row there: a customer's unpaid attempts are one abandoned checkout, a
 * customer who paid afterwards is left out, and old no-payment free samples
 * never count. Keep the two in step.
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * How long after the customer's last "Pay" press a checkout counts as
 * abandoned (30 minutes, as management asked on 2026-12-01). Long enough for
 * CCAvenue's page (3-D Secure, a second card); a customer who pays even later
 * shows as paid on the dashboard the email links to.
 */
export const ABANDONED_AFTER_MS = 30 * MINUTE_MS;

/**
 * Checkouts older than this are never emailed. Stops the first run (or the
 * first after an outage) from mailing out weeks of history; those are already
 * on the Abandoned Orders page.
 */
export const LOOKBACK_MS = 48 * HOUR_MS;

/**
 * Emails per run. The rest go out on the next run, which keeps one run well
 * inside Vercel's time limit.
 */
export const MAX_EMAILS_PER_RUN = 10;

/**
 * A paid order up to this long BEFORE an unpaid attempt still covers it: a
 * double-clicked Pay, or a retry right after paying, leaves a stray row.
 */
export const DUPLICATE_WINDOW_MS = 15 * MINUTE_MS;

export type CheckoutRow = {
  orderId: string;
  email: string | null;
  phone: string | null;
  checkoutDate: Date;
  checkout: boolean;
  paymentStatus: boolean;
  isfreesample: boolean | null;
};

export type PaidRow = Pick<
  CheckoutRow,
  'orderId' | 'email' | 'phone' | 'checkoutDate'
> & { transactionDate: Date | null };

export type AbandonedCheckout<T extends CheckoutRow> = T & {
  attempts: number;
  /** Every unpaid attempt in the group, oldest first. The newest is the row itself. */
  attemptRows: T[];
};

export type AlertPlan<T extends CheckoutRow> = {
  /** Abandoned checkouts to email now, oldest first. */
  toSend: AbandonedCheckout<T>[];
  /**
   * Retries of a checkout that was already emailed. They are recorded as
   * covered, without an email, so a customer who retries after the alert
   * does not trigger a second one.
   */
  alreadyCovered: string[];
  /** Checkouts whose last attempt is under ABANDONED_AFTER_MS old; looked at again next run. */
  waiting: number;
};

/**
 * Free samples from the old no-payment flow (plain numeric order id) were
 * placed without a checkout payment, so they can never be "abandoned". Current
 * free samples pay AED 15 shipping through CCAvenue like any order.
 */
export const isLegacyFreeSample = (row: CheckoutRow): boolean =>
  row.isfreesample === true && /^\d+$/.test(String(row.orderId));

export const isAbandonedCheckout = (row: CheckoutRow): boolean =>
  row.paymentStatus !== true &&
  row.checkout === true &&
  !isLegacyFreeSample(row);

/** Email first, then the phone's digits, then the order itself. */
export const customerKey = (
  row: Pick<CheckoutRow, 'orderId' | 'email' | 'phone'>,
): string => {
  const email = (row.email ?? '').trim().toLowerCase();
  if (email) return `email:${email}`;
  const phone = (row.phone ?? '').replace(/[^0-9]/g, '');
  if (phone) return `phone:${phone}`;
  return `order:${row.orderId}`;
};

/** When a paid order was paid; older rows may only have the checkout date. */
const paidAt = (row: PaidRow): number =>
  (row.transactionDate ?? row.checkoutDate).getTime();

export const planAbandonedAlerts = <T extends CheckoutRow>(
  unpaid: T[],
  paid: PaidRow[],
  alerted: ReadonlySet<string>,
  now: Date,
): AlertPlan<T> => {
  const paidTimes = new Map<string, number[]>();
  for (const row of paid) {
    const key = customerKey(row);
    paidTimes.set(key, [...(paidTimes.get(key) ?? []), paidAt(row)]);
  }

  const attemptsByCustomer = new Map<string, T[]>();
  for (const row of unpaid) {
    if (!isAbandonedCheckout(row)) continue;
    const key = customerKey(row);
    const startedAt = row.checkoutDate.getTime();
    const paidAfter = (paidTimes.get(key) ?? []).some(
      (time) => time >= startedAt - DUPLICATE_WINDOW_MS,
    );
    if (paidAfter) continue;
    attemptsByCustomer.set(key, [...(attemptsByCustomer.get(key) ?? []), row]);
  }

  const toSend: AbandonedCheckout<T>[] = [];
  const alreadyCovered: string[] = [];
  let waiting = 0;

  for (const attempts of attemptsByCustomer.values()) {
    const oldestFirst = [...attempts].sort(
      (a, b) => a.checkoutDate.getTime() - b.checkoutDate.getTime(),
    );
    const newest = oldestFirst[oldestFirst.length - 1];
    const orderIds = oldestFirst.map((row) => row.orderId);

    if (orderIds.some((orderId) => alerted.has(orderId))) {
      alreadyCovered.push(
        ...orderIds.filter((orderId) => !alerted.has(orderId)),
      );
      continue;
    }
    // The customer may still be paying.
    if (now.getTime() - newest.checkoutDate.getTime() < ABANDONED_AFTER_MS) {
      waiting += 1;
      continue;
    }
    toSend.push({
      ...newest,
      attempts: oldestFirst.length,
      attemptRows: oldestFirst,
    });
  }

  toSend.sort((a, b) => a.checkoutDate.getTime() - b.checkoutDate.getTime());
  return { toSend, alreadyCovered, waiting };
};
