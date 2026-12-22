/**
 * The order team's email about one abandoned checkout: who the customer is,
 * how to reach them, where they came from and what was in the cart. Team only;
 * the customer never gets this email.
 */
// The shared mailer: it pauses all sending after a rejected SMTP login so the
// host's firewall does not block the server.
import { transporter } from '../utils/mailer';
import {
  formatDubaiTime,
  OrderSourceForEmail,
  orderSourceBannerHtml,
} from '../sales-products/order-source';
import { cleanDeliveryLocation } from '../sales-products/delivery-location';
import { AbandonedCheckout, CheckoutRow } from './abandoned-checkouts.lib';

const SITE = 'https://cheapfloors.ae';
export const ABANDONED_ORDERS_URL = `${SITE}/dashboard/abundant`;
// The storefront header's logo (cheapfloor-frontend public/assets/images/logo.png).
const LOGO = `${SITE}/assets/images/logo.png`;
const BRAND_YELLOW = '#FEB907';

/** The salesProducts columns the email shows. */
export type AbandonedCheckoutRow = CheckoutRow &
  OrderSourceForEmail & {
    firstName: string;
    lastName: string;
    address: string | null;
    city: string;
    emirate: string | null;
    country: string;
    note: string | null;
    /** The Google Maps pin the customer shared at checkout, when they did. */
    deliveryLocation?: string | null;
    totalPrice: number;
    shipmentFee: number | null;
    products: unknown[];
    /** CCAvenue's answer (Failure, Aborted...); null when the customer never came back. */
    gatewayStatus: string | null;
  };

/** One cart line as the storefront stores it (types/prod.d.ts ICart). Every field may be missing. */
type CartLine = {
  name?: unknown;
  image?: unknown;
  category?: unknown;
  totalPrice?: unknown;
  squareMeter?: unknown;
  requiredBoxes?: unknown;
  requiredQty?: unknown;
  isClearance?: unknown;
  addInstallation?: unknown;
  installationCost?: unknown;
  selectedColor?: { colorName?: unknown; color?: unknown } | null;
};

const escapeHtml = (value: unknown): string =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        ch
      ] as string,
  );

const text = (value: unknown): string => escapeHtml(String(value ?? '').trim());

const aed = (value: number): string =>
  `AED ${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Only http(s) links make it into an href or src; anything else is dropped. */
const safeUrl = (value: unknown): string => {
  const url = String(value ?? '').trim();
  return /^https?:\/\//i.test(url) ? escapeHtml(url) : '';
};

/** Digits for a wa.me link. UAE numbers typed as 05x... become 9715x... */
export const whatsappNumber = (phone: string): string => {
  let digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = `971${digits.slice(1)}`;
  return digits;
};

/** "1 hour 20 minutes ago", "3 hours ago", "2 days ago". */
export const timeAgo = (from: Date, now: Date): string => {
  const minutes = Math.max(
    0,
    Math.round((now.getTime() - from.getTime()) / 60000),
  );
  const plural = (count: number, unit: string) =>
    `${count} ${unit}${count === 1 ? '' : 's'}`;
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return `${plural(hours, 'hour')}${rest ? ` ${plural(rest, 'minute')}` : ''} ago`;
  }
  return `${plural(Math.floor(hours / 24), 'day')} ago`;
};

const isAccessory = (line: CartLine) =>
  String(line.category ?? '')
    .trim()
    .toLowerCase() === 'accessories';

/** What the customer chose: area or pieces, colour, installation. */
const lineDetails = (line: CartLine, freeSample: boolean): string => {
  const details: string[] = [];
  if (freeSample) {
    details.push('Sample piece');
  } else if (isAccessory(line)) {
    const pieces = Number(line.requiredBoxes) || Number(line.requiredQty);
    if (pieces) details.push(`${pieces} piece${pieces === 1 ? '' : 's'}`);
  } else {
    const area = Number(line.squareMeter);
    const boxes = Number(line.requiredBoxes);
    if (area) {
      details.push(
        line.isClearance === true
          ? `Bundle: ${area.toFixed(2)} SQM`
          : `${area} SQM${boxes ? ` (${boxes} box${boxes === 1 ? '' : 'es'})` : ''}`,
      );
    }
    if (line.addInstallation === true) {
      details.push(`Installation ${aed(Number(line.installationCost) || 0)}`);
    }
  }
  const colour = line.selectedColor?.colorName || line.selectedColor?.color;
  if (colour) details.push(`Colour: ${String(colour)}`);
  return details.map(text).join(' &middot; ');
};

const renderLine = (raw: unknown, freeSample: boolean): string => {
  const line = (raw ?? {}) as CartLine;
  const image = safeUrl(line.image);
  const details = lineDetails(line, freeSample);
  const total = Number(line.totalPrice) || 0;

  return `<tr>
          <td style="padding:10px 8px 10px 0;width:64px;vertical-align:top;border-bottom:1px solid #eeeeee;">${
            image
              ? `<img src="${image}" alt="" width="56" height="56" style="display:block;width:56px;height:56px;object-fit:cover;">`
              : ''
          }</td>
          <td style="padding:10px 8px;vertical-align:top;font-size:14px;line-height:20px;color:#000000;border-bottom:1px solid #eeeeee;">
            <b>${text(line.name) || 'Product'}</b>${details ? `<br><span style="font-size:12px;color:#6b7280;">${details}</span>` : ''}
          </td>
          <td style="padding:10px 0 10px 8px;vertical-align:top;font-size:14px;text-align:right;white-space:nowrap;color:#000000;border-bottom:1px solid #eeeeee;">${total ? aed(total) : 'Free'}</td>
        </tr>`;
};

const detailRow = (label: string, valueHtml: string) =>
  valueHtml
    ? `<tr>
          <td style="padding:5px 12px 5px 0;font-size:13px;color:#6b7280;white-space:nowrap;vertical-align:top;">${label}</td>
          <td style="padding:5px 0;font-size:14px;color:#000000;vertical-align:top;">${valueHtml}</td>
        </tr>`
    : '';

/** Where the customer stopped, from CCAvenue's answer. */
export const paymentOutcome = (gatewayStatus: string | null): string => {
  const status = (gatewayStatus ?? '').trim();
  if (!status) return 'Left on the payment page without paying';
  if (/^abort/i.test(status)) return 'Cancelled on the payment page';
  return `Payment did not go through (CCAvenue: ${status})`;
};

export const renderAbandonedCheckoutEmail = (
  checkout: AbandonedCheckout<AbandonedCheckoutRow>,
  now: Date,
): { subject: string; html: string } => {
  const name =
    `${checkout.firstName ?? ''} ${checkout.lastName ?? ''}`.trim() ||
    'A customer';
  const total = Number(checkout.totalPrice) || 0;
  const shipping = Number(checkout.shipmentFee) || 0;
  const products = checkout.products ?? [];
  const freeSample = checkout.isfreesample === true;
  const kind = freeSample ? 'free sample checkout' : 'checkout';

  const phone = String(checkout.phone ?? '').trim();
  const wa = whatsappNumber(phone);
  const phoneHtml = phone
    ? `<a href="tel:${escapeHtml(phone.replace(/[^\d+]/g, ''))}" style="color:#000000;">${text(phone)}</a>${
        wa
          ? ` &nbsp;<a href="https://wa.me/${wa}" style="color:#000000;font-weight:bold;">WhatsApp</a>`
          : ''
      }`
    : '';
  const email = String(checkout.email ?? '').trim();
  const emailHtml = email
    ? `<a href="mailto:${escapeHtml(email)}" style="color:#000000;">${text(email)}</a>`
    : '';
  const address = [
    checkout.address,
    checkout.city,
    checkout.emirate,
    checkout.country,
  ]
    .map((part) => String(part ?? '').trim())
    .filter((part, index, all) => part && all.indexOf(part) === index)
    .map(text)
    .join(', ');
  // Checked again here, so only a Google Maps link can be put into the email.
  const locationPin = cleanDeliveryLocation(checkout.deliveryLocation);
  const locationPinHtml = locationPin
    ? `<a href="${escapeHtml(locationPin)}" target="_blank" rel="noopener noreferrer" style="color:#000000;font-weight:bold;">Open in Google Maps</a>`
    : '';
  const attempts =
    checkout.attempts > 1
      ? `Pressed Pay ${checkout.attempts} times (${checkout.attemptRows.map((row) => text(row.orderId)).join(', ')})`
      : text(checkout.orderId);

  const subject = `Abandoned ${kind}: ${name} - ${aed(total)}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Abandoned checkout</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:600px;margin:20px auto;background-color:#ffffff;">
    <div style="padding:24px 24px 8px;text-align:center;">
      <img src="${LOGO}" alt="Cheap Floors" style="max-width:200px;height:auto;">
    </div>
    <div style="padding:8px 24px 0;">
      <p style="margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#000000;font-weight:bold;"><span style="background:${BRAND_YELLOW};padding:2px 6px;">Abandoned ${kind}</span></p>
      <h1 style="margin:10px 0 4px;font-size:22px;line-height:28px;color:#000000;">${text(name)} did not finish paying</h1>
      <p style="margin:0 0 6px;font-size:14px;line-height:21px;color:#444444;">
        Reached the payment page ${escapeHtml(timeAgo(checkout.checkoutDate, now))}
        (${escapeHtml(formatDubaiTime(checkout.checkoutDate))}, Dubai) with ${aed(total)} in the cart.
      </p>
      <p style="margin:0 0 4px;font-size:14px;line-height:21px;color:#444444;">${escapeHtml(paymentOutcome(checkout.gatewayStatus))}.</p>
    </div>
    ${orderSourceBannerHtml(checkout)}
    <div style="padding:8px 24px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 20px;background:#FFF9E6;border-left:3px solid ${BRAND_YELLOW};">
        <tr><td style="padding:12px 14px;">
          <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            ${detailRow('Phone', phoneHtml)}
            ${detailRow('Email', emailHtml)}
            ${detailRow('Address', address)}
            ${detailRow('Location pin', locationPinHtml)}
            ${detailRow('Note', text(checkout.note))}
            ${detailRow('Checkout', attempts)}
          </table>
        </td></tr>
      </table>
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;">
        <tr>
          <th colspan="2" style="padding:0 0 6px;font-size:12px;text-align:left;color:#6b7280;font-weight:normal;border-bottom:2px solid #000000;">Product</th>
          <th style="padding:0 0 6px;font-size:12px;text-align:right;color:#6b7280;font-weight:normal;border-bottom:2px solid #000000;">Total</th>
        </tr>
        ${products.map((line) => renderLine(line, freeSample)).join('\n        ')}
        <tr>
          <td colspan="2" style="padding:10px 8px 2px 0;font-size:13px;text-align:right;color:#6b7280;">Shipping</td>
          <td style="padding:10px 0 2px 8px;font-size:13px;text-align:right;white-space:nowrap;color:#000000;">${shipping ? aed(shipping) : 'Free'}</td>
        </tr>
        <tr>
          <td colspan="2" style="padding:4px 8px 0 0;font-size:15px;text-align:right;font-weight:bold;color:#000000;">Cart total</td>
          <td style="padding:4px 0 0 8px;font-size:15px;text-align:right;font-weight:bold;white-space:nowrap;color:#000000;">${aed(total)}</td>
        </tr>
      </table>
      <a href="${ABANDONED_ORDERS_URL}" style="display:block;width:220px;margin:28px auto 8px;padding:11px 10px;text-align:center;background-color:${BRAND_YELLOW};color:#000000;font-weight:bold;text-decoration:none;font-size:14px;">Open Abandoned Orders</a>
    </div>
    <div style="padding:6px 24px 20px;font-size:12px;line-height:18px;color:#6b7280;text-align:center;">
      Sent once per abandoned checkout, about 30 minutes after the customer's last try. Customers who pay
      later are left out. Replying to this email writes to the customer.
    </div>
  </div>
</body>
</html>`;

  return { subject, html };
};

/**
 * Who gets these emails: the order inboxes plus Ali's, as the team asked on
 * 2026-12-05.
 */
export const DEFAULT_ABANDONED_CHECKOUT_RECIPIENTS = [
  'orders@cheapfloors.ae',
  'tgbncdigital@gmail.com',
  'ordershubdxb@gmail.com',
  'alisheikh1979@gmail.com',
];

/**
 * ABANDONED_CHECKOUT_EMAILS (comma-separated) replaces the default list
 * without a code change.
 */
export const abandonedCheckoutRecipients = (): string => {
  const fromEnv = (process.env.ABANDONED_CHECKOUT_EMAILS ?? '')
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean);
  return (
    fromEnv.length ? fromEnv : DEFAULT_ABANDONED_CHECKOUT_RECIPIENTS
  ).join(',');
};

export const sendAbandonedCheckoutEmail = async (
  checkout: AbandonedCheckout<AbandonedCheckoutRow>,
  now: Date,
): Promise<void> => {
  const to = abandonedCheckoutRecipients();
  const { subject, html } = renderAbandonedCheckoutEmail(checkout, now);
  const replyTo = String(checkout.email ?? '').trim();

  await transporter.sendMail({
    from: `Abandoned Checkout @CF <${process.env.EMAIL_USER}>`,
    to,
    ...(replyTo ? { replyTo } : {}),
    subject,
    html,
  });
};
