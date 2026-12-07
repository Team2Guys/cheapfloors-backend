import { buildInvoice, invoiceNumber, paymentState, renderInvoicePdf } from './invoice';

const order = {
  orderId: 'CF10234',
  firstName: 'Stefan',
  lastName: 'Chevalier',
  email: 'buyer@example.com',
  phone: '0501234567',
  address: 'Madinat Hind 4 , ',
  city: 'Dubai',
  emirate: 'Dubai',
  country: 'United Arab Emirates',
  shipmentFee: 0,
  totalPrice: 5075.95,
  shippingMethod: { name: 'Standard Shipping' },
  paymentStatus: true,
  transactionDate: '2026-11-23T13:05:00Z',
  products: [
    {
      id: 7,
      name: 'Richmond SPC Eco - Cappuccino',
      category: 'spc-flooring',
      price: 69.9,
      squareMeter: '52.5',
      requiredBoxes: 24,
      addInstallation: true,
      installationCost: 1312.5,
      totalPrice: 4982.25,
    },
    {
      id: 3,
      name: 'Skirting',
      category: 'Accessories',
      price: 46.85,
      requiredBoxes: 2,
      totalPrice: 93.7,
      selectedColor: { colorName: 'White', color: '#fff' },
    },
  ],
};

describe('invoice model', () => {
  it('numbers the invoice after the order', () => {
    expect(invoiceNumber(order)).toBe('INV-CF10234');
  });

  it('splits flooring into area x price per m2, with installation as its own line', () => {
    const invoice = buildInvoice(order);
    const [floor, install, skirting] = invoice.lines;

    expect(floor.quantityLabel).toBe('52.50 m²');
    expect(floor.unitPrice).toBe(69.9);
    expect(floor.amount).toBe(3669.75);
    expect(floor.specs).toEqual(
      expect.arrayContaining([
        { label: 'Boxes', value: '24' },
        { label: 'Installation', value: 'Included' },
      ]),
    );

    expect(install.name).toBe('Installation — Richmond SPC Eco - Cappuccino');
    expect(install.amount).toBe(1312.5);
    expect(install.unitPrice).toBe(25);

    expect(skirting.quantityLabel).toBe('2 pcs');
    expect(skirting.amount).toBe(93.7);
    expect(skirting.specs[0]).toEqual({ label: 'Colour', value: 'White (#fff)' });
  });

  it('adds up without any tax line: subtotal + shipment = total', () => {
    const invoice = buildInvoice(order);
    expect(invoice.subtotal).toBe(5075.95);
    expect(invoice.shipment).toBe(0);
    expect(invoice.total).toBe(5075.95);
    expect(JSON.stringify(invoice)).not.toMatch(/VAT/);
  });

  it('tidies the address and phone', () => {
    const invoice = buildInvoice(order);
    expect(invoice.deliveryLines).toEqual(['Madinat Hind 4', 'Dubai, United Arab Emirates']);
    expect(invoice.customer.phone).toBe('+971 50 123 4567');
    expect(invoice.date).toBe('23 Nov 2026');
  });

  it('reads the payment state from the order', () => {
    expect(paymentState(order)).toBe('paid');
    expect(paymentState({ ...order, orderStatus: 'cancel' })).toBe('cancelled');
    expect(paymentState({ ...order, paymentStatus: false })).toBe('pending');
    expect(paymentState({ ...order, paymentStatus: false, success: false })).toBe('failed');
    expect(paymentState({ ...order, isfreesample: true, totalPrice: 0 })).toBe('free');
  });

  it('shows a free sample as sample pieces at no charge', () => {
    const invoice = buildInvoice({
      ...order,
      isfreesample: true,
      totalPrice: 15,
      shipmentFee: 15,
    });
    expect(invoice.lines.map((line) => line.amount)).toEqual([0, 0]);
    expect(invoice.lines[0].specs).toContainEqual({ label: 'Sample piece' });
    expect(invoice.total).toBe(15);
  });
});

describe('invoice PDF', () => {
  it('renders an A4 PDF', async () => {
    const pdf = await renderInvoicePdf(order);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(3000);
    if (process.env.SAVE_INVOICE) require('fs').writeFileSync(process.env.SAVE_INVOICE, pdf);
  });

  it('flows a long order onto more pages', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...order.products[0], id: i }));
    const pdf = await renderInvoicePdf({ ...order, products: many });
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? [];
    expect(pages.length).toBeGreaterThan(1);
  });
});
