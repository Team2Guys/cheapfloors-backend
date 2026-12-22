import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  DUPLICATE_WINDOW_MS,
  LOOKBACK_MS,
  MAX_EMAILS_PER_RUN,
  planAbandonedAlerts,
} from './abandoned-checkouts.lib';
import { sendAbandonedCheckoutEmail } from './abandoned-checkouts.email';

export type AlertRunSummary = {
  /** Checkout of each email sent, the newest attempt of its group. */
  emailed: string[];
  /** Checkout whose email failed; it is tried again on the next run. */
  failed: string[];
  /** Left for the next run: over MAX_EMAILS_PER_RUN, or after a failed send. */
  deferred: number;
  /** Abandoned less than 30 minutes ago; looked at again next run. */
  waiting: number;
  /** Retries of checkouts already emailed, recorded without a new email. */
  covered: number;
};

/**
 * Emails the order team about checkouts customers left unpaid. Run by the
 * scheduler through GET /backend/cron/abandoned-checkouts; safe to run as
 * often as wanted, since each checkout is recorded in abandonedCheckoutAlerts
 * and only ever emailed once.
 */
@Injectable()
export class AbandonedCheckoutsService {
  private readonly logger = new Logger(AbandonedCheckoutsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async alertTeam(now: Date = new Date()): Promise<AlertRunSummary> {
    const since = new Date(now.getTime() - LOOKBACK_MS);

    const [unpaid, paid] = await Promise.all([
      this.prisma.salesProducts.findMany({
        where: {
          paymentStatus: false,
          checkout: true,
          checkoutDate: { gte: since },
        },
        select: {
          orderId: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          address: true,
          city: true,
          emirate: true,
          country: true,
          note: true,
          deliveryLocation: true,
          checkoutDate: true,
          checkout: true,
          paymentStatus: true,
          isfreesample: true,
          totalPrice: true,
          shipmentFee: true,
          products: true,
          gatewayStatus: true,
          channel: true,
          sourceTracked: true,
          firstTouchDetail: true,
          lastTouchDetail: true,
          firstVisit: true,
          landingPage: true,
          gclid: true,
          fbclid: true,
          touchPath: true,
        },
      }),
      // Paid orders that could cover those attempts: paid after them, or at
      // most DUPLICATE_WINDOW_MS before.
      this.prisma.salesProducts.findMany({
        where: {
          paymentStatus: true,
          OR: [
            {
              transactionDate: {
                gte: new Date(since.getTime() - DUPLICATE_WINDOW_MS),
              },
            },
            {
              checkoutDate: {
                gte: new Date(since.getTime() - DUPLICATE_WINDOW_MS),
              },
            },
          ],
        },
        select: {
          orderId: true,
          email: true,
          phone: true,
          checkoutDate: true,
          transactionDate: true,
        },
      }),
    ]);

    const alerted = unpaid.length
      ? await this.prisma.abandonedCheckoutAlerts.findMany({
          where: { orderId: { in: unpaid.map((row) => row.orderId) } },
          select: { orderId: true },
        })
      : [];

    const plan = planAbandonedAlerts(
      unpaid,
      paid,
      new Set(alerted.map((row) => row.orderId)),
      now,
    );

    if (plan.alreadyCovered.length) {
      await this.prisma.abandonedCheckoutAlerts.createMany({
        data: plan.alreadyCovered.map((orderId) => ({ orderId, sentAt: now })),
        skipDuplicates: true,
      });
    }

    const emailed: string[] = [];
    const failed: string[] = [];
    let handled = 0;

    for (const checkout of plan.toSend.slice(0, MAX_EMAILS_PER_RUN)) {
      handled += 1;
      const orderIds = checkout.attemptRows.map((row) => row.orderId);

      // Claim before sending: a second run at the same moment (a scheduler
      // retry) inserts nothing here and skips the email instead of sending it
      // twice.
      const claimed = await this.prisma.abandonedCheckoutAlerts.createMany({
        data: orderIds.map((orderId) => ({ orderId, sentAt: now })),
        skipDuplicates: true,
      });
      if (claimed.count < orderIds.length) continue;

      try {
        await sendAbandonedCheckoutEmail(checkout, now);
        emailed.push(checkout.orderId);
      } catch (error: any) {
        failed.push(checkout.orderId);
        this.logger.error(
          `Abandoned checkout email for ${checkout.orderId} failed: ${error?.message ?? error}`,
        );
        // Released, so the next run tries again.
        await this.prisma.abandonedCheckoutAlerts
          .deleteMany({ where: { orderId: { in: orderIds } } })
          .catch((releaseError: any) =>
            this.logger.error(
              `Could not release ${checkout.orderId} for a retry: ${releaseError?.message ?? releaseError}`,
            ),
          );
        // A failed send usually means the mailbox is down; the rest wait for
        // the next run rather than each waiting for its own timeout.
        break;
      }
    }

    const summary: AlertRunSummary = {
      emailed,
      failed,
      deferred: plan.toSend.length - handled,
      waiting: plan.waiting,
      covered: plan.alreadyCovered.length,
    };
    if (emailed.length || failed.length) {
      this.logger.log(`Abandoned checkout alerts: ${JSON.stringify(summary)}`);
    }
    return summary;
  }
}
