// The real order email handler, with nodemailer replaced: the order emails
// carry no VAT, and finance and purchasing get the invoice PDF with a new
// order (the same inboxes as Cheap Blinds).
const sendMail = jest.fn().mockResolvedValue({});
jest.mock('nodemailer', () => {
  const transport = { createTransport: () => ({ sendMail }) };
  return { __esModule: true, default: transport, ...transport };
});

import { sendEmailHandler } from '../utils/helper';

const order = {
  orderId: 'CF10234',
  firstName: 'Test',
  lastName: 'Buyer',
  email: 'buyer@example.com',
  phone: '+971501234567',
  address: 'Somewhere',
  emirate: 'Dubai',
  city: 'Dubai',
  country: 'AE',
  totalPrice: 3844,
  shipmentFee: 0,
  paymentStatus: false,
  products: [
    {
      id: 1,
      name: 'Richmond SPC Eco - Cappuccino',
      category: 'spc-flooring',
      price: 73.22,
      squareMeter: '52.5',
      requiredBoxes: 24,
      totalPrice: 3844,
      image: 'https://example.com/x.png',
    },
  ],
  shippingMethod: { name: 'Standard Shipping' },
  transactionDate: new Date('2026-11-23T10:00:00Z'),
};

const mails = () => sendMail.mock.calls.map(([mail]) => mail);
const to = (address: string) => mails().find((mail) => String(mail.to).includes(address));

describe('order email: no VAT, invoice PDF for finance and purchasing', () => {
  beforeEach(() => {
    sendMail.mockClear();
    process.env.EMAIL_USER = 'orders@cheapfloors.test';
    delete process.env.FINANCE_MAIL;
    delete process.env.PURCHASE_MAIL;
    process.env.FINANCE_MAIL2 = ' ';
  });

  it('shows the price as charged and never mentions VAT', async () => {
    await sendEmailHandler(order as any, 'buyer@example.com');
    for (const mail of mails()) {
      expect(mail.html).not.toMatch(/VAT/);
    }
    const html = to('buyer@example.com').html as string;
    expect(html).toContain('>Price</th>');
    expect(html).toContain('>3844.00</td>');
    expect(html).toMatch(/>Subtotal<\/td>\s*<td[^>]*>3844.00<\/td>/);
    expect(html).toMatch(/>Total<\/td>\s*<td[^>]*>3844<\/td>/);
  });

  it('sends finance and purchasing the confirmation with the invoice attached', async () => {
    await sendEmailHandler(order as any, 'buyer@example.com');

    for (const [address, tag] of [
      ['finance@twoguys.ae', '[Finance]'],
      ['purchase@twoguys.ae', '[Purchase]'],
    ]) {
      const mail = to(address);
      expect(mail).toBeDefined();
      expect(mail.subject.startsWith(tag)).toBe(true);
      expect(mail.html).not.toContain('Order source');
      expect(mail.attachments).toHaveLength(1);
      expect(mail.attachments[0].filename).toBe('INV-CF10234.pdf');
      expect(mail.attachments[0].content.subarray(0, 5).toString()).toBe('%PDF-');
    }
    // FINANCE_MAIL2 set blank switches that copy off.
    expect(mails()).toHaveLength(4);
    // The customer's copy has no attachment.
    expect(to('buyer@example.com').attachments).toBeUndefined();
  });

  it('sends no invoice copies with the shipped and delivered letters', async () => {
    await sendEmailHandler({ ...order, deliveryDate: new Date() } as any, 'buyer@example.com', 'shipped');
    expect(to('finance@twoguys.ae')).toBeUndefined();
    expect(mails().every((mail) => !mail.attachments)).toBe(true);
  });
});
