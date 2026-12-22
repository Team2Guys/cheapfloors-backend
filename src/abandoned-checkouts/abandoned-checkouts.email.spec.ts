// nodemailer replaced, so nothing is sent.
const sendMail = jest.fn().mockResolvedValue({});
jest.mock('nodemailer', () => {
  const transport = { createTransport: () => ({ sendMail }) };
  return { __esModule: true, default: transport, ...transport };
});

import {
  abandonedCheckoutRecipients,
  AbandonedCheckoutRow,
  DEFAULT_ABANDONED_CHECKOUT_RECIPIENTS,
  paymentOutcome,
  renderAbandonedCheckoutEmail,
  sendAbandonedCheckoutEmail,
  whatsappNumber,
} from './abandoned-checkouts.email';
import { AbandonedCheckout } from './abandoned-checkouts.lib';

const NOW = new Date('2026-11-30T12:00:00.000Z');

const checkout = (
  overrides: Partial<AbandonedCheckoutRow> = {},
): AbandonedCheckout<AbandonedCheckoutRow> => {
  const base: AbandonedCheckoutRow = {
    orderId: 'ORD-B',
    firstName: 'Omar',
    lastName: 'Ali',
    email: 'omar@example.com',
    phone: '050 123 4567',
    address: 'Villa 12',
    city: 'Al Barsha',
    emirate: 'Dubai',
    country: 'United Arab Emirates',
    note: null,
    checkoutDate: new Date('2026-11-30T09:00:00.000Z'),
    checkout: true,
    paymentStatus: false,
    isfreesample: false,
    totalPrice: 3150,
    shipmentFee: 0,
    gatewayStatus: null,
    products: [
      {
        name: 'Oak SPC Flooring',
        image: 'https://res.cloudinary.com/demo/oak.jpg',
        category: 'SPC Flooring',
        squareMeter: 25,
        requiredBoxes: 11,
        totalPrice: 2650,
        addInstallation: true,
        installationCost: 500,
        selectedColor: { colorName: 'Natural Oak', color: '#c8a27a' },
      },
      {
        name: 'Skirting',
        category: 'Accessories',
        requiredBoxes: 4,
        totalPrice: 500,
      },
    ],
    channel: 'Google Ads',
    sourceTracked: 'Google Ads - Campaign 999 - "spc flooring dubai"',
    gclid: 'Cj0-test',
    ...overrides,
  };
  return {
    ...base,
    attempts: 2,
    attemptRows: [{ ...base, orderId: 'ORD-A' }, base],
  };
};

describe('abandoned checkout email', () => {
  const env = { ...process.env };
  beforeEach(() => {
    sendMail.mockClear();
    process.env.EMAIL_USER = 'orders@example.com';
    delete process.env.ABANDONED_CHECKOUT_EMAILS;
  });
  afterAll(() => {
    process.env = env;
  });

  it('names the customer and cart value in the subject', () => {
    expect(renderAbandonedCheckoutEmail(checkout(), NOW).subject).toBe(
      'Abandoned checkout: Omar Ali - AED 3,150.00',
    );
    expect(
      renderAbandonedCheckoutEmail(checkout({ isfreesample: true }), NOW)
        .subject,
    ).toBe('Abandoned free sample checkout: Omar Ali - AED 3,150.00');
  });

  it('shows contact links, source, attempts and what was chosen', () => {
    const { html } = renderAbandonedCheckoutEmail(checkout(), NOW);
    expect(html).toContain('href="tel:0501234567"');
    expect(html).toContain('href="https://wa.me/971501234567"');
    expect(html).toContain('href="mailto:omar@example.com"');
    expect(html).toContain('Pressed Pay 2 times (ORD-A, ORD-B)');
    expect(html).toContain('3 hours ago');
    expect(html).toContain('Left on the payment page without paying');
    expect(html).toContain('Google Ads - Campaign 999');
    expect(html).toContain('25 SQM (11 boxes)');
    expect(html).toContain('Installation AED 500.00');
    expect(html).toContain('Colour: Natural Oak');
    expect(html).toContain('4 pieces');
    expect(html).toContain('https://cheapfloors.ae/dashboard/abundant');
    // The source shows once, in the block near the top.
    expect(html.split('>Order source</p>')).toHaveLength(2);
    expect(html).not.toContain('Order source details');
  });

  it('links the location pin the customer shared, and only a Google Maps one', () => {
    const pin = 'https://maps.app.goo.gl/AbCdEf123';
    const withPin = renderAbandonedCheckoutEmail(
      checkout({ deliveryLocation: pin }),
      NOW,
    ).html;
    expect(withPin).toContain('Location pin');
    expect(withPin).toContain(`href="${pin}"`);

    expect(renderAbandonedCheckoutEmail(checkout(), NOW).html).not.toContain(
      'Location pin',
    );
    const bad = renderAbandonedCheckoutEmail(
      checkout({ deliveryLocation: 'https://evil.example/maps' }),
      NOW,
    ).html;
    expect(bad).not.toContain('Location pin');
    expect(bad).not.toContain('evil.example');
  });

  it('escapes what the customer typed and drops non-http images', () => {
    const { html } = renderAbandonedCheckoutEmail(
      checkout({
        lastName: '<script>alert(1)</script>',
        note: '<img src=x onerror="alert(1)">',
        products: [{ name: '<b>Tile</b>', image: 'javascript:alert(1)' }],
      }),
      NOW,
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x onerror="alert(1)">');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;b&gt;Tile&lt;/b&gt;');
  });

  it('sends to the requested inboxes with the customer as reply-to', async () => {
    await sendAbandonedCheckoutEmail(checkout(), NOW);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe(
      'orders@cheapfloors.ae,tgbncdigital@gmail.com,ordershubdxb@gmail.com,alisheikh1979@gmail.com',
    );
    expect(mail.from).toBe('Abandoned Checkout @CF <orders@example.com>');
    expect(mail.replyTo).toBe('omar@example.com');
  });

  it('lets ABANDONED_CHECKOUT_EMAILS replace the list', () => {
    process.env.ABANDONED_CHECKOUT_EMAILS = ' a@example.com, ,b@example.com ';
    expect(abandonedCheckoutRecipients()).toBe('a@example.com,b@example.com');
    process.env.ABANDONED_CHECKOUT_EMAILS = ' , ';
    expect(abandonedCheckoutRecipients()).toBe(
      DEFAULT_ABANDONED_CHECKOUT_RECIPIENTS.join(','),
    );
  });
});

describe('paymentOutcome', () => {
  it('reads CCAvenue statuses', () => {
    expect(paymentOutcome(null)).toBe(
      'Left on the payment page without paying',
    );
    expect(paymentOutcome('Aborted')).toBe('Cancelled on the payment page');
    expect(paymentOutcome('Failure')).toBe(
      'Payment did not go through (CCAvenue: Failure)',
    );
  });
});

describe('whatsappNumber', () => {
  it('normalises UAE numbers for wa.me', () => {
    expect(whatsappNumber('+971 50 123 4567')).toBe('971501234567');
    expect(whatsappNumber('0501234567')).toBe('971501234567');
    expect(whatsappNumber('')).toBe('');
  });
});
