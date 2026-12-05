import PDFDocument from 'pdfkit';
import { INVOICE_LOGO_PNG } from './invoice-logo';

// ---------------------------------------------------------------------------
// The Cheap Floors delivery invoice, as a PDF.
//
// The same document the dashboard prints from the orders page
// (cheapfloor-frontend src/app/dashboard/orders/invoice). Nothing is stored:
// the number, date and every line are worked out from the order record each
// time, so it can never drift from the order it belongs to.
//
// The model half of this file matches the dashboard's `invoice-data.ts`; keep
// the two in step so the emailed PDF and the printed page say the same thing.
// The render half draws it with pdfkit, which needs no browser and so runs
// inside the Vercel function that sends the email.
//
// Cheap Floors charges no VAT, so there is no tax line anywhere: every price
// is shown as charged and subtotal + shipment is the total.
// ---------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */

export const INVOICE_COMPANY = {
  name: 'Cheap Floors',
  phone: '+971 50 597 4385',
  email: 'cs@cheapfloors.ae',
  website: 'www.cheapfloors.ae',
  location: 'Dubai, UAE',
  currency: 'AED',
};

export type InvoiceOrder = {
  orderId?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  emirate?: string | null;
  country?: string | null;
  products?: any[] | null;
  shipmentFee?: number | null;
  totalPrice?: number | null;
  shippingMethod?: { name?: string | null } | null;
  paymentStatus?: boolean | null;
  success?: boolean | null;
  orderStatus?: string | null;
  isfreesample?: boolean | null;
  transactionDate?: string | Date | null;
  checkoutDate?: string | Date | null;
  pay_methodType?: string | null;
  cardLastDigits?: number | null;
};

const text = (value: unknown): string =>
  typeof value === 'string'
    ? value.trim()
    : value == null
      ? ''
      : String(value).trim();

const number = (value: unknown): number | null => {
  const parsed =
    typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : null;
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Collapses the checkout's " , " spacing and stray trailing commas. */
const tidyAddressLine = (value: unknown): string =>
  text(value)
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/(^,\s*)|(,\s*$)/g, '')
    .trim();

/** "INV-CF10001". */
export const invoiceNumber = (order: InvoiceOrder): string =>
  `INV-${text(order.orderId) || 'DRAFT'}`;

/** The payment moment when there was one, otherwise when checkout began. */
export const invoiceDateIso = (order: InvoiceOrder): string | Date | null =>
  order.transactionDate || order.checkoutDate || null;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "15 Sep 2026" on the Dubai clock, matching the printed invoice. */
export const formatInvoiceDate = (iso?: string | Date | null): string => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  }).formatToParts(date);
  const read = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const month = MONTHS[Number(read('month')) - 1] ?? read('month');
  return `${read('day')} ${month} ${read('year')}`;
};

export const money = (value?: number | null): string =>
  (typeof value === 'number' && Number.isFinite(value) ? value : 0).toLocaleString(
    'en-AE',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  );

/** "52.5" stays "52.50"; whole numbers stay whole. */
const quantityNumber = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(2);

/**
 * "+971 55 894 8145" from however the customer typed it. Anything that is
 * not a 9-digit UAE number is returned as typed rather than guessed at.
 */
export const formatPhone = (value: unknown): string => {
  const raw = text(value);
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00971')) digits = digits.slice(5);
  else if (digits.startsWith('971')) digits = digits.slice(3);
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length !== 9) return raw;
  return `+971 ${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`;
};

export const customerName = (order: InvoiceOrder): string =>
  [text(order.firstName), text(order.lastName)].filter(Boolean).join(' ');

/** Street line first, then "City, Emirate, Country" with repeats removed. */
export const addressLines = (order: InvoiceOrder): string[] => {
  const street = tidyAddressLine(order.address);
  const locality: string[] = [];
  for (const part of [order.city, order.emirate, order.country].map(text)) {
    if (
      part &&
      part.toLowerCase() !== 'other' &&
      !locality.some((seen) => seen.toLowerCase() === part.toLowerCase())
    ) {
      locality.push(part);
    }
  }
  return [street, locality.join(', ')].filter(Boolean);
};

/** "Standard Shipping · Dubai" — the service and the emirate it goes to. */
export const shippingSummary = (order: InvoiceOrder): string => {
  const label = text(order.shippingMethod?.name) || 'Standard Shipping';
  const emirate = text(order.emirate);
  return emirate ? `${label} · ${emirate}` : label;
};

export type SpecLine = { label: string; value?: string };

export type InvoiceLine = {
  key: string;
  name: string;
  /** What the quantity counts: "52.50 m²", "3 pcs", "1". */
  quantityLabel: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  specs: SpecLine[];
};

export const isAccessory = (item: any): boolean => {
  const category = text(item?.category).toLowerCase();
  return category === 'accessories' || category === 'accessory';
};

const colourOf = (item: any): string => {
  const name = text(item?.selectedColor?.colorName);
  const code = text(item?.selectedColor?.color);
  if (name && code && name.toLowerCase() !== code.toLowerCase()) {
    return `${name} (${code})`;
  }
  return name || code;
};

/**
 * One order item as invoice lines. Flooring is sold by area, so its line is
 * the area at the price per m²; installation, when it was added, is its own
 * line so each row's quantity × unit price is its amount. Accessories are
 * sold by the piece. A free sample is one sample piece at no charge.
 */
export const invoiceLines = (
  item: any,
  index: number,
  isFreeSample = false,
): InvoiceLine[] => {
  const key = String(item?.id ?? index);
  const name = text(item?.name) || 'Product';
  const colour = colourOf(item);

  if (isFreeSample) {
    const specs: SpecLine[] = [{ label: 'Sample piece' }];
    if (colour) specs.unshift({ label: 'Colour', value: colour });
    return [
      { key, name, quantityLabel: '1', quantity: 1, unitPrice: 0, amount: 0, specs },
    ];
  }

  if (isAccessory(item)) {
    const pieces = Math.max(1, Math.round(number(item?.requiredBoxes) ?? 1));
    const unitPrice = number(item?.price) ?? number(item?.pricePerBox) ?? 0;
    const amount = number(item?.totalPrice) ?? unitPrice * pieces;
    const specs: SpecLine[] = [];
    if (colour) specs.push({ label: 'Colour', value: colour });
    specs.push({ label: 'Accessory' });
    return [
      {
        key,
        name,
        quantityLabel: `${pieces} ${pieces === 1 ? 'pc' : 'pcs'}`,
        quantity: pieces,
        unitPrice,
        amount: round2(amount),
        specs,
      },
    ];
  }

  const area = Math.max(0, number(item?.squareMeter) ?? 0);
  const unitPrice = number(item?.price) ?? 0;
  const installation =
    item?.addInstallation === true ? Math.max(0, number(item?.installationCost) ?? 0) : 0;
  const charged = number(item?.totalPrice) ?? unitPrice * area + installation;
  const boxes = Math.round(number(item?.requiredBoxes) ?? 0);

  const specs: SpecLine[] = [];
  if (colour) specs.push({ label: 'Colour', value: colour });
  if (boxes > 0) specs.push({ label: 'Boxes', value: String(boxes) });
  if (item?.isClearance) specs.push({ label: 'Clearance bundle' });
  specs.push({ label: 'Installation', value: installation > 0 ? 'Included' : 'Not included' });

  const lines: InvoiceLine[] = [
    {
      key,
      name,
      quantityLabel: `${quantityNumber(area)} m²`,
      quantity: area,
      unitPrice,
      amount: round2(charged - installation),
      specs,
    },
  ];

  if (installation > 0) {
    lines.push({
      key: `${key}-installation`,
      name: `Installation — ${name}`,
      quantityLabel: `${quantityNumber(area)} m²`,
      quantity: area,
      unitPrice: area > 0 ? round2(installation / area) : installation,
      amount: round2(installation),
      specs: [],
    });
  }

  return lines;
};

export type PaymentState = 'paid' | 'free' | 'pending' | 'failed' | 'cancelled';

export const paymentState = (order: InvoiceOrder): PaymentState => {
  const stage = text(order.orderStatus).toLowerCase();
  if (stage === 'cancel' || stage === 'canceled' || stage === 'cancelled') return 'cancelled';
  if (order.isfreesample && !number(order.totalPrice)) return 'free';
  if (order.paymentStatus) return 'paid';
  if (order.success === false) return 'failed';
  return 'pending';
};

export const PAYMENT_LABEL: Record<PaymentState, string> = {
  paid: 'Paid',
  free: 'Free',
  pending: 'Pending',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export const BALANCE_NOTE: Record<PaymentState, string> = {
  paid: 'Paid · no balance due',
  free: 'Free sample · no charge',
  pending: 'Payment pending · due before delivery',
  failed: 'Payment failed · due before delivery',
  cancelled: 'Order cancelled',
};

const BASE_TERMS = [
  'Please check your order properly at the time of delivery — count the boxes and inspect the product, colour and packaging in front of the delivery agent. Any damage, shortage or discrepancy must be reported at the time of delivery; claims raised later cannot be accepted.',
  'Quantities are supplied for the area confirmed by the customer at the time of ordering. Unused items in their original packaging can be returned within 7 days of delivery, in line with the Cheap Floors return and refund policy.',
  'Warranty cover is as stated for each product and excludes damage from misuse, incorrect installation or normal wear.',
  'Installation is the customer’s responsibility unless an installation line appears on this invoice.',
  'Slight variation in shade and pattern between production batches and screen images is normal and is not considered a defect.',
];

const PAYMENT_TERM: Record<PaymentState, string> = {
  paid: 'Prices are in UAE Dirhams. This invoice confirms full payment received; no balance is due.',
  free: 'Prices are in UAE Dirhams. This is a free sample order; no payment is due.',
  pending: 'Prices are in UAE Dirhams. The amount due must be settled before or on delivery.',
  failed: 'Prices are in UAE Dirhams. The amount due must be settled before or on delivery.',
  cancelled:
    'Prices are in UAE Dirhams. This order has been cancelled; any payment made will be refunded.',
};

/** "Credit Card ···· 4242" when the gateway reported it, else null. */
export const paymentMethodLabel = (order: InvoiceOrder): string | null => {
  const type = text(order.pay_methodType);
  if (!type) return null;
  const last = text(order.cardLastDigits);
  return last ? `${type} ···· ${last}` : type;
};

/** "1 item", "3 items", "2 samples". */
export const itemCountLabel = (count: number, isFreeSample: boolean): string => {
  const noun = isFreeSample ? 'sample' : 'item';
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
};

export type InvoiceModel = {
  number: string;
  date: string;
  orderNumber: string;
  currency: string;
  customer: { name: string; phone: string; email: string };
  deliveryLines: string[];
  shipping: string;
  lines: InvoiceLine[];
  itemCount: number;
  subtotal: number;
  shipment: number;
  total: number;
  payment: PaymentState;
  paymentLabel: string;
  paymentMethod: string | null;
  balanceNote: string;
  isFreeSample: boolean;
  terms: string[];
};

/** Builds the whole invoice from one order record. */
export const buildInvoice = (order: InvoiceOrder): InvoiceModel => {
  const payment = paymentState(order);
  const isFreeSample = order.isfreesample === true;
  const items = Array.isArray(order.products) ? order.products : [];
  const lines = items.flatMap((item, index) => invoiceLines(item, index, isFreeSample));
  const subtotal = round2(lines.reduce((sum, line) => sum + line.amount, 0));
  const shipment = number(order.shipmentFee) ?? 0;
  const total = number(order.totalPrice) ?? subtotal + shipment;

  return {
    number: invoiceNumber(order),
    date: formatInvoiceDate(invoiceDateIso(order)),
    orderNumber: text(order.orderId) || '—',
    currency: INVOICE_COMPANY.currency,
    customer: {
      name: customerName(order) || 'Customer',
      phone: formatPhone(order.phone),
      email: text(order.email),
    },
    deliveryLines: addressLines(order),
    shipping: shippingSummary(order),
    lines,
    itemCount: items.length,
    subtotal,
    shipment,
    total,
    payment,
    paymentLabel: PAYMENT_LABEL[payment],
    paymentMethod: paymentMethodLabel(order),
    balanceNote: BALANCE_NOTE[payment],
    isFreeSample,
    terms: [...BASE_TERMS, PAYMENT_TERM[payment]],
  };
};

// ---------------------------------------------------------------------------
// Rendering
//
// A4, drawn at fixed positions in the printed invoice's own palette. The
// built-in Helvetica stands in for the site's fonts, which would need their
// files bundled to embed. Long orders flow onto further pages at a line
// boundary, with the table heading repeated.
// ---------------------------------------------------------------------------

type Doc = PDFKit.PDFDocument;

// 12mm margins, as the printed page's @page rule.
const PAGE = { w: 595.28, h: 841.89 };
const MARGIN = { x: 36, top: 34, bottom: 34 };
const X0 = MARGIN.x;
const X1 = PAGE.w - MARGIN.x;
const W = X1 - X0;
const BOTTOM = PAGE.h - MARGIN.bottom;

const INK = '#111111';
const MUTED = '#555555';
const FAINT = '#8a8580';
const LINE = '#d9d4cc';
const PANEL = '#f3efe8';
const PANEL_LINE = '#e5dfd5';
const TERMS_INK = '#2b2b2b';

const REG = 'Helvetica';
const BOLD = 'Helvetica-Bold';

const COLS = { qty: 64, unit: 72, amount: 80 };
const CELL_PAD = 9;
const SPEC_GAP = 12;

export const renderInvoicePdf = (order: InvoiceOrder): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const invoice = buildInvoice(order);
    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      info: { Title: `Invoice ${invoice.number}`, Author: INVOICE_COMPANY.name },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      drawInvoice(doc, invoice);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });

const rule = (doc: Doc, y: number, color: string, width = 1) =>
  doc.moveTo(X0, y).lineTo(X1, y).lineWidth(width).strokeColor(color).stroke();

const smallCaps = (
  doc: Doc,
  label: string,
  x: number,
  y: number,
  options: PDFKit.Mixins.TextOptions = {},
) =>
  doc
    .font(BOLD)
    .fontSize(7)
    .fillColor(FAINT)
    .text(label.toUpperCase(), x, y, { characterSpacing: 1.1, ...options });

const heightOf = (doc: Doc, font: string, size: number, value: string, width: number) =>
  doc.font(font).fontSize(size).heightOfString(value, { width });

function drawInvoice(doc: Doc, invoice: InvoiceModel) {
  let y = drawHeader(doc, invoice);
  y = drawParties(doc, invoice, y);
  y = drawLines(doc, invoice, y);
  y = drawTotals(doc, invoice, y);
  y = drawTerms(doc, invoice, y);
  y = drawSignatures(doc, y);
  drawFooter(doc, invoice, y);
}

function drawHeader(doc: Doc, invoice: InvoiceModel): number {
  const top = MARGIN.top;
  const logoH = 34;
  doc.image(INVOICE_LOGO_PNG, X0, top, { height: logoH });
  doc
    .font(REG)
    .fontSize(9)
    .fillColor(MUTED)
    .text(`${INVOICE_COMPANY.phone}   ·   ${INVOICE_COMPANY.website}`, X0, top + logoH + 9);

  doc
    .font(BOLD)
    .fontSize(22)
    .fillColor(INK)
    .text('INVOICE', X0, top, { width: W, align: 'right', characterSpacing: 6 });

  let metaY = top + 22 + 12;
  const rows: [string, string][] = [
    ['Invoice No.', invoice.number],
    ['Invoice Date', invoice.date],
    ['Order No.', invoice.orderNumber],
    ['Currency', invoice.currency],
  ];
  for (const [key, value] of rows) {
    doc.font(REG).fontSize(9).fillColor(MUTED).text(key, X1 - 210, metaY, { width: 100, align: 'right' });
    doc.font(BOLD).fontSize(9).fillColor(INK).text(value, X1 - 100, metaY, { width: 100, align: 'right' });
    metaY += 13;
  }

  const y = Math.max(top + logoH + 9 + 12, metaY) + 10;
  rule(doc, y, INK, 1.5);
  return y + 16;
}

function drawParties(doc: Doc, invoice: InvoiceModel, top: number): number {
  const gap = 16;
  const c1 = 150;
  const c2 = 190;
  const c3 = W - c1 - c2 - gap * 2;
  const x1 = X0;
  const x2 = x1 + c1 + gap;
  const x3 = x2 + c2 + gap;

  // Billed to
  let y = top;
  smallCaps(doc, 'Billed to', x1, y);
  y += 13;
  doc.font(BOLD).fontSize(10.5).fillColor(INK).text(invoice.customer.name, x1, y, { width: c1 });
  y = doc.y + 2;
  doc.font(REG).fontSize(9).fillColor(MUTED);
  if (invoice.customer.phone) {
    doc.text(invoice.customer.phone, x1, y, { width: c1 });
    y = doc.y + 1;
  }
  if (invoice.customer.email) {
    doc.text(invoice.customer.email, x1, y, { width: c1 });
    y = doc.y;
  }
  const h1 = y - top;

  // Delivery address
  y = top;
  smallCaps(doc, 'Delivery address', x2, y);
  y += 13;
  doc.font(REG).fontSize(9).fillColor(MUTED);
  const lines = invoice.deliveryLines.length ? invoice.deliveryLines : ['—'];
  for (const line of lines) {
    doc.text(line, x2, y, { width: c2 });
    y = doc.y + 1;
  }
  y += 6;
  doc.font(REG).fontSize(9).fillColor(MUTED).text('Shipping: ', x2, y, { width: c2, continued: true });
  doc.font(BOLD).fillColor(INK).text(invoice.shipping);
  y = doc.y;
  const h2 = y - top;

  // Amount due panel
  const pad = 12;
  const noteH = heightOf(doc, REG, 8.5, invoice.balanceNote, c3 - pad * 2);
  const h3 = pad + 9 + 6 + 20 + 5 + noteH + pad;
  doc.rect(x3, top, c3, h3).lineWidth(1).fillAndStroke(PANEL, PANEL_LINE);
  smallCaps(doc, 'Amount due', x3 + pad, top + pad, { width: c3 - pad * 2, align: 'right' });
  doc
    .font(BOLD)
    .fontSize(17)
    .fillColor(INK)
    .text(`${invoice.currency} ${money(invoice.total)}`, x3 + pad, top + pad + 9 + 6, {
      width: c3 - pad * 2,
      align: 'right',
    });
  doc
    .font(REG)
    .fontSize(8.5)
    .fillColor(MUTED)
    .text(invoice.balanceNote, x3 + pad, top + pad + 9 + 6 + 20 + 5, {
      width: c3 - pad * 2,
      align: 'right',
    });

  const bottom = top + Math.max(h1, h2, h3) + 14;
  rule(doc, bottom, LINE, 1);
  return bottom + 12;
}

function drawTableHead(doc: Doc, y: number): number {
  const nameW = W - COLS.qty - COLS.unit - COLS.amount;
  const h = 22;
  doc.rect(X0, y, W, h).fill(INK);
  doc.font(BOLD).fontSize(7).fillColor('#ffffff');
  const textY = y + 8;
  const opts = { characterSpacing: 1 };
  doc.text('PRODUCT & SPECIFICATION', X0 + CELL_PAD, textY, opts);
  doc.text('QTY', X0 + nameW, textY, { width: COLS.qty, align: 'center', ...opts });
  doc.text('UNIT', X0 + nameW + COLS.qty, textY, { width: COLS.unit - CELL_PAD, align: 'right', ...opts });
  doc.text('AMOUNT', X0 + nameW + COLS.qty + COLS.unit, textY, {
    width: COLS.amount - CELL_PAD,
    align: 'right',
    ...opts,
  });
  return y + h;
}

const specText = (spec: SpecLine) =>
  spec.value !== undefined ? `${spec.label}: ${spec.value}` : spec.label;

function lineHeight(doc: Doc, line: InvoiceLine, nameW: number): number {
  const textW = nameW - CELL_PAD * 2;
  let h = heightOf(doc, BOLD, 10, line.name, textW);
  if (line.specs.length) {
    h += 7;
    const colW = (textW - SPEC_GAP) / 2;
    for (let i = 0; i < line.specs.length; i += 2) {
      const pair = line.specs.slice(i, i + 2);
      h += Math.max(...pair.map((spec) => heightOf(doc, REG, 8.5, specText(spec), colW))) + 2;
    }
  }
  return h + CELL_PAD * 2;
}

function drawLines(doc: Doc, invoice: InvoiceModel, top: number): number {
  const nameW = W - COLS.qty - COLS.unit - COLS.amount;
  const textW = nameW - CELL_PAD * 2;
  const colW = (textW - SPEC_GAP) / 2;
  let y = drawTableHead(doc, top);

  if (!invoice.lines.length) {
    doc.font(REG).fontSize(9).fillColor(MUTED).text('This order has no line items.', X0 + CELL_PAD, y + CELL_PAD);
    y += 30;
    rule(doc, y, INK, 1);
    return y + 8;
  }

  invoice.lines.forEach((line, index) => {
    const rowH = lineHeight(doc, line, nameW);
    if (y + rowH > BOTTOM) {
      doc.addPage();
      y = drawTableHead(doc, MARGIN.top);
    }

    let ty = y + CELL_PAD;
    const tx = X0 + CELL_PAD;
    doc.font(BOLD).fontSize(10).fillColor(INK).text(line.name, tx, ty, { width: textW });
    ty = doc.y;
    if (line.specs.length) {
      ty += 7;
      for (let i = 0; i < line.specs.length; i += 2) {
        const pair = line.specs.slice(i, i + 2);
        let rowMax = 0;
        pair.forEach((spec, column) => {
          const sx = tx + column * (colW + SPEC_GAP);
          doc.font(REG).fontSize(8.5);
          if (spec.value !== undefined) {
            doc.fillColor(MUTED).text(`${spec.label}: `, sx, ty, { width: colW, continued: true });
            doc.fillColor(INK).text(spec.value);
          } else {
            doc.fillColor(MUTED).text(spec.label, sx, ty, { width: colW });
          }
          rowMax = Math.max(rowMax, heightOf(doc, REG, 8.5, specText(spec), colW));
        });
        ty += rowMax + 2;
      }
    }

    const numY = y + CELL_PAD + 1;
    doc.font(REG).fontSize(9.5).fillColor(INK);
    doc.text(line.quantityLabel, X0 + nameW, numY, { width: COLS.qty, align: 'center' });
    doc.text(money(line.unitPrice), X0 + nameW + COLS.qty, numY, { width: COLS.unit - CELL_PAD, align: 'right' });
    doc.font(BOLD).text(money(line.amount), X0 + nameW + COLS.qty + COLS.unit, numY, {
      width: COLS.amount - CELL_PAD,
      align: 'right',
    });

    y += rowH;
    const isLast = index === invoice.lines.length - 1;
    rule(doc, y, isLast ? INK : LINE, 1);
  });

  return y + 8;
}

function drawTotals(doc: Doc, invoice: InvoiceModel, top: number): number {
  const boxW = 230;
  const x = X1 - boxW;
  const valueW = 100;
  const labelW = boxW - valueW - 8;
  const rows: [string, string, boolean][] = [
    [`Subtotal (${itemCountLabel(invoice.itemCount, invoice.isFreeSample)})`, money(invoice.subtotal), false],
    ['Shipment', invoice.shipment > 0 ? money(invoice.shipment) : 'Free', false],
    ['Payment status', invoice.paymentLabel, true],
    ...(invoice.paymentMethod
      ? ([['Payment method', invoice.paymentMethod, false]] as [string, string, boolean][])
      : []),
  ];
  const needed = rows.length * 15 + 12 + 24;
  let y = top;
  if (y + needed > BOTTOM) {
    doc.addPage();
    y = MARGIN.top;
  }

  for (const [key, value, strong] of rows) {
    doc.font(REG).fontSize(9).fillColor(MUTED).text(key, x, y, { width: labelW });
    doc
      .font(strong ? BOLD : REG)
      .fontSize(9)
      .fillColor(INK)
      .text(value, x + labelW + 8, y, { width: valueW, align: 'right' });
    y += 15;
  }
  y += 2;
  doc.moveTo(x, y).lineTo(X1, y).lineWidth(1.5).strokeColor(INK).stroke();
  y += 9;
  doc.font(BOLD).fontSize(11).fillColor(INK);
  doc.text('Total', x, y, { width: labelW });
  doc.text(`${invoice.currency} ${money(invoice.total)}`, x + labelW + 8, y, { width: valueW, align: 'right' });
  return y + 14 + 10;
}

function termsHeight(doc: Doc, terms: string[], textW: number): number {
  // Measured in bold, which is never narrower than regular, so the first
  // clause's bold lead-in can never push the panel short.
  return terms.reduce((sum, term) => sum + heightOf(doc, BOLD, 8.5, term, textW) + 3, 0);
}

function drawTerms(doc: Doc, invoice: InvoiceModel, top: number): number {
  const padX = 14;
  const padY = 10;
  const numberW = 14;
  const textW = W - padX * 2 - numberW;
  const panelH = padY + 9 + 7 + termsHeight(doc, invoice.terms, textW) + padY;
  let y = top;
  if (y + panelH > BOTTOM) {
    doc.addPage();
    y = MARGIN.top;
  }

  doc.rect(X0, y, W, panelH).lineWidth(1).fillAndStroke(PANEL, PANEL_LINE);
  smallCaps(doc, 'Terms & conditions', X0 + padX, y + padY);
  let ty = y + padY + 9 + 7;
  invoice.terms.forEach((term, index) => {
    doc.font(REG).fontSize(8.5).fillColor(TERMS_INK).text(`${index + 1}.`, X0 + padX, ty, { width: numberW });
    const dash = index === 0 ? term.indexOf(' — ') : -1;
    const tx = X0 + padX + numberW;
    if (dash > 0) {
      doc.font(BOLD).fillColor(INK).text(term.slice(0, dash), tx, ty, { width: textW, continued: true });
      doc.font(REG).fillColor(TERMS_INK).text(term.slice(dash));
    } else {
      doc.font(REG).fillColor(TERMS_INK).text(term, tx, ty, { width: textW });
    }
    ty = doc.y + 3;
  });
  return y + panelH + 14;
}

function drawSignatures(doc: Doc, top: number): number {
  const gap = 16;
  const boxW = (W - gap) / 2;
  const boxH = 84;
  let y = top;
  if (y + boxH > BOTTOM) {
    doc.addPage();
    y = MARGIN.top;
  }
  const boxes: [number, string][] = [
    [X0, 'Received & checked by customer'],
    [X0 + boxW + gap, 'Delivered by'],
  ];
  for (const [x, title] of boxes) {
    doc.rect(x, y, boxW, boxH).lineWidth(1).strokeColor(LINE).stroke();
    smallCaps(doc, title, x + 12, y + 10);
    let ly = y + 10 + 9 + 10;
    for (const field of ['Name', 'Signature']) {
      doc.font(REG).fontSize(8.5).fillColor(MUTED).text(field, x + 12, ly + 10);
      const lineY = ly + 22;
      doc.moveTo(x + 12, lineY).lineTo(x + boxW - 12, lineY).lineWidth(1.2).strokeColor(INK).stroke();
      ly += 25;
    }
  }
  return y + boxH;
}

function drawFooter(doc: Doc, invoice: InvoiceModel, top: number) {
  // Two lines of 8.5pt text under a rule. It sits at the foot of the page
  // when there is room, and only spills onto a new page when even that cannot
  // fit below the signatures.
  const footerH = 12 + 24;
  let y = Math.max(top + 24, BOTTOM - footerH);
  if (y + footerH > BOTTOM) {
    doc.addPage();
    y = MARGIN.top;
  }
  rule(doc, y, LINE, 1);
  y += 12;
  doc.font(REG).fontSize(8.5).fillColor(MUTED);
  const half = W / 2;
  doc.text(`Thank you for your order with ${INVOICE_COMPANY.name}.`, X0, y, { width: half + 40 });
  doc.text(
    `Support: ${INVOICE_COMPANY.phone} (WhatsApp)   ·   ${INVOICE_COMPANY.email}`,
    X0,
    doc.y + 1,
    { width: half + 40 },
  );
  doc.text(`${INVOICE_COMPANY.name} · ${INVOICE_COMPANY.location}`, X0 + half + 40, y, {
    width: half - 40,
    align: 'right',
  });
  doc.text(`Invoice ${invoice.number}`, X0 + half + 40, doc.y + 1, { width: half - 40, align: 'right' });
}
