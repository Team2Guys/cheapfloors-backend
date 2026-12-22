// The real order email handler, with nodemailer replaced, to check that the
// source reaches the team's copy only.
const sendMail = jest.fn().mockResolvedValue({});
jest.mock('nodemailer', () => {
  const transport = { createTransport: () => ({ sendMail }) };
  return { __esModule: true, default: transport, ...transport };
});

import { sendEmailHandler } from '../utils/helper';

const order = {
  orderId: 'ORD-1',
  firstName: 'Test',
  lastName: 'Buyer',
  email: 'buyer@example.com',
  phone: '+971501234567',
  address: 'Somewhere',
  emirate: 'Dubai',
  city: 'Dubai',
  country: 'AE',
  totalPrice: 2340,
  shipmentFee: 0,
  products: [],
  shippingMethod: { name: 'Standard Shipping' },
  transactionDate: new Date('2026-11-16T10:00:00Z'),
  channel: 'Google Ads',
  sourceTracked: 'Google Ads - Campaign 999 - "spc flooring dubai" [p]',
  lastTouchDetail: 'Google Ads - Campaign 999 - "spc flooring dubai" [p]',
  gclid: 'Cj0KCQ-test',
};

const sent = () =>
  sendMail.mock.calls.map(([mail]) => ({ to: mail.to, html: mail.html as string }));

describe('order email: source in the team copy only', () => {
  beforeEach(() => {
    sendMail.mockClear();
    process.env.EMAIL_USER = 'orders@cheapfloors.test';
  });

  it('new order: source block above Purchase Details and details at the end for the team', async () => {
    await sendEmailHandler(order as any, 'buyer@example.com');
    const [team, customer] = sent();

    expect(team.to).toContain('orders@cheapfloors.test');
    const banner = team.html.indexOf('>Order source</p>');
    expect(banner).toBeGreaterThan(-1);
    // The cheapblinds layout: inside the order content, just above the
    // purchase table — not up by the order number.
    expect(banner).toBeGreaterThan(team.html.indexOf('Order Confirmation</h1>'));
    expect(banner).toBeLessThan(team.html.indexOf('Purchase Details'));
    // One source block only: the old details box at the end is gone.
    expect(team.html.split('>Order source</p>')).toHaveLength(2);
    expect(team.html).not.toContain('Order source details');

    expect(customer.to).toBe('buyer@example.com');
    expect(customer.html).not.toContain('Order source');
    expect(customer.html).not.toContain('Cj0KCQ-test');
  });

  it('an untracked order shows no source block at all', async () => {
    const { channel, sourceTracked, lastTouchDetail, gclid, ...untracked } = order;
    await sendEmailHandler(untracked as any, 'buyer@example.com');
    const [team] = sent();
    expect(team.html).not.toContain('Order source');
  });

  it('the delivery pin is its own block above Purchase Details in the team copy', async () => {
    const pin = 'https://www.google.com/maps?q=25.204849,55.270783';
    await sendEmailHandler({ ...order, deliveryLocation: pin } as any, 'buyer@example.com');
    const [team, customer] = sent();

    const block = team.html.indexOf('>Delivery location pin</p>');
    expect(block).toBeGreaterThan(team.html.indexOf('>Order source</p>'));
    expect(block).toBeLessThan(team.html.indexOf('Purchase Details'));
    expect(team.html.slice(block, team.html.indexOf('Purchase Details'))).toContain(`href="${pin}"`);

    // The customer keeps the one line under their address, without the team's block.
    expect(customer.html).not.toContain('Delivery location pin');
    expect(customer.html).toContain(`href="${pin}"`);
  });

  it('the team block shows without a tracked source, and never for a non-Google link', async () => {
    const { channel, sourceTracked, lastTouchDetail, gclid, ...untracked } = order;
    await sendEmailHandler(
      { ...untracked, deliveryLocation: '25.2048,55.2708' } as any,
      'buyer@example.com',
    );
    expect(sent()[0].html).toContain('>Delivery location pin</p>');
    expect(sent()[0].html).toContain('href="https://www.google.com/maps?q=25.204800,55.270800"');

    sendMail.mockClear();
    await sendEmailHandler(
      { ...order, deliveryLocation: 'https://evil.example/maps?q=1,2' } as any,
      'buyer@example.com',
    );
    for (const mail of sent()) {
      expect(mail.html).not.toContain('Delivery location pin');
      expect(mail.html).not.toContain('evil.example');
    }

    sendMail.mockClear();
    await sendEmailHandler(order as any, 'buyer@example.com');
    expect(sent()[0].html).not.toContain('Delivery location pin');
  });

  it('shipped and delivered updates carry no source', async () => {
    await sendEmailHandler({ ...order, deliveryDate: new Date() } as any, 'buyer@example.com', 'shipped');
    for (const mail of sent()) expect(mail.html).not.toContain('Order source');
  });
});
