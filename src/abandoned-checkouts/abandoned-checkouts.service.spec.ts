import { AbandonedCheckoutsService } from './abandoned-checkouts.service';
import { sendAbandonedCheckoutEmail } from './abandoned-checkouts.email';
import { MAX_EMAILS_PER_RUN } from './abandoned-checkouts.lib';

jest.mock('./abandoned-checkouts.email', () => ({
  sendAbandonedCheckoutEmail: jest.fn(),
}));

const send = sendAbandonedCheckoutEmail as jest.MockedFunction<
  typeof sendAbandonedCheckoutEmail
>;

const NOW = new Date('2026-11-30T12:00:00.000Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60000);

const unpaidRow = (
  orderId: string,
  minutesAgo: number,
  email = `${orderId}@example.com`,
) => ({
  orderId,
  firstName: 'Test',
  lastName: orderId,
  email,
  phone: '+971500000000',
  address: null,
  city: 'Dubai',
  emirate: 'Dubai',
  country: 'United Arab Emirates',
  note: null,
  checkoutDate: ago(minutesAgo),
  checkout: true,
  paymentStatus: false,
  isfreesample: false,
  totalPrice: 500,
  shipmentFee: 0,
  products: [{ name: 'Tile', totalPrice: 500 }],
  gatewayStatus: null,
});

/** A minimal stand-in for the two Prisma tables, keeping alert rows in memory. */
const fakePrisma = (
  unpaid: ReturnType<typeof unpaidRow>[],
  alerted: string[] = [],
) => {
  const alerts = new Set(alerted);
  const prisma = {
    salesProducts: {
      findMany: jest.fn(({ where }) =>
        Promise.resolve(where.paymentStatus ? [] : unpaid),
      ),
    },
    abandonedCheckoutAlerts: {
      findMany: jest.fn(({ where }) =>
        Promise.resolve(
          where.orderId.in
            .filter((id: string) => alerts.has(id))
            .map((orderId: string) => ({ orderId })),
        ),
      ),
      createMany: jest.fn(({ data }) => {
        const fresh = data.filter(
          (row: { orderId: string }) => !alerts.has(row.orderId),
        );
        fresh.forEach((row: { orderId: string }) => alerts.add(row.orderId));
        return Promise.resolve({ count: fresh.length });
      }),
      deleteMany: jest.fn(({ where }) => {
        where.orderId.in.forEach((id: string) => alerts.delete(id));
        return Promise.resolve({ count: where.orderId.in.length });
      }),
    },
  };
  return { prisma, alerts };
};

const serviceWith = (prisma: unknown) =>
  new AbandonedCheckoutsService(prisma as any);

describe('AbandonedCheckoutsService.alertTeam', () => {
  beforeEach(() => send.mockReset().mockResolvedValue(undefined));

  it('emails each abandoned checkout once and records it', async () => {
    const { prisma, alerts } = fakePrisma([
      unpaidRow('ORD1', 90),
      unpaidRow('ORD2', 20),
    ]);
    const service = serviceWith(prisma);

    const first = await service.alertTeam(NOW);
    expect(first).toEqual({
      emailed: ['ORD1'],
      failed: [],
      deferred: 0,
      waiting: 1,
      covered: 0,
    });
    expect(alerts.has('ORD1')).toBe(true);

    const second = await service.alertTeam(NOW);
    expect(second.emailed).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('only reads unpaid checkouts from the last 48 hours', async () => {
    const { prisma } = fakePrisma([]);
    await serviceWith(prisma).alertTeam(NOW);
    const where = prisma.salesProducts.findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      paymentStatus: false,
      checkout: true,
      checkoutDate: { gte: ago(48 * 60) },
    });
  });

  it('releases a checkout whose email failed and stops for this run', async () => {
    const { prisma, alerts } = fakePrisma([
      unpaidRow('ORD1', 200),
      unpaidRow('ORD2', 100),
    ]);
    send.mockRejectedValueOnce(new Error('SMTP down'));

    const summary = await serviceWith(prisma).alertTeam(NOW);
    expect(summary).toEqual({
      emailed: [],
      failed: ['ORD1'],
      deferred: 1,
      waiting: 0,
      covered: 0,
    });
    expect(alerts.size).toBe(0);

    const retry = await serviceWith(prisma).alertTeam(NOW);
    expect(retry.emailed).toEqual(['ORD1', 'ORD2']);
  });

  it('skips a checkout another run has just claimed', async () => {
    const { prisma } = fakePrisma([unpaidRow('ORD1', 90)]);
    prisma.abandonedCheckoutAlerts.createMany.mockResolvedValueOnce({
      count: 0,
    });

    const summary = await serviceWith(prisma).alertTeam(NOW);
    expect(summary.emailed).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('records retries of an emailed checkout without emailing again', async () => {
    const shared = 'buyer@example.com';
    const { prisma, alerts } = fakePrisma(
      [unpaidRow('ORD1', 300, shared), unpaidRow('ORD2', 90, shared)],
      ['ORD1'],
    );

    const summary = await serviceWith(prisma).alertTeam(NOW);
    expect(summary.covered).toBe(1);
    expect(alerts.has('ORD2')).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });

  it(`sends at most ${MAX_EMAILS_PER_RUN} emails per run`, async () => {
    const rows = Array.from({ length: MAX_EMAILS_PER_RUN + 3 }, (_, i) =>
      unpaidRow(`ORD${i + 1}`, 200 - i),
    );
    const { prisma } = fakePrisma(rows);

    const summary = await serviceWith(prisma).alertTeam(NOW);
    expect(summary.emailed).toHaveLength(MAX_EMAILS_PER_RUN);
    expect(summary.deferred).toBe(3);
  });
});
