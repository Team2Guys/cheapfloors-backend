// CCAvenue checks every billing field before it shows the card page. A value
// that is too long or holds a character it does not accept sends the customer
// straight back with order_status=Invalid, before they can pay (orders CF10390
// and CF10391: a typed 40-character area name, where billing_city takes 30
// letters). The order keeps exactly what the customer typed; only the copy
// sent to CCAvenue is cleaned here.
//
// Dropping "&" and "=" also matters: the request is a plain key=value&...
// string, so either one in an address would break it or add a parameter.

export interface BillingInput {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  otherCity?: string | null;
  emirate?: string | null;
  country?: string | null;
}

const NOT_LETTERS = /[^A-Za-z]+/g;
const NOT_LETTERS_OR_DIGITS = /[^A-Za-z0-9]+/g;

/** Cut at the last whole word that fits. */
const fit = (value: string, max: number): string => {
  if (value.length <= max) return value;
  const cut = value.slice(0, max + 1);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : value.slice(0, max)).trim();
};

const clean = (value: unknown, notAllowed: RegExp, max: number): string =>
  fit(
    String(value ?? '')
      .normalize('NFKD')
      // Accents and apostrophes go without leaving a gap: "Za'abeel" -> "Zaabeel".
      .replace(/[\u0300-\u036f'`\u2018\u2019]/g, '')
      .replace(notAllowed, ' ')
      .trim(),
    max,
  );

/**
 * The email, or nothing when CCAvenue may refuse it: it is documented to take
 * only letters, digits, "@", "." and "_". An address cannot be reworded, and
 * the field is optional, so it is left out rather than blocking the payment.
 */
const acceptedEmail = (value: unknown): string => {
  const email = String(value ?? '').trim();
  return /^[A-Za-z0-9._]+@[A-Za-z0-9._]+$/.test(email) ? email : '';
};

/**
 * The billing field CCAvenue's message names ("billing city ..."), for the
 * storefront to point the customer at. Null when it names none.
 */
export const refusedBillingField = (
  ...messages: (string | undefined)[]
): string | null =>
  messages
    .join(' ')
    .toLowerCase()
    .match(/billing[\s_]*(name|address|city|state|country|tel|email)/)?.[1] ??
  null;

/** The billing_* parameters, within CCAvenue's limits. */
export const ccavenueBillingParams = (
  billing: BillingInput,
): Record<string, string> => {
  const typedCity =
    billing.city?.trim().toLowerCase() === 'other'
      ? billing.otherCity
      : billing.city;
  const state = clean(billing.emirate, NOT_LETTERS, 30);
  // Text with no Latin letters (Arabic, say) cleans to nothing: fall back
  // rather than send the field empty.
  const city = clean(typedCity, NOT_LETTERS, 30) || state || 'Dubai';

  return {
    billing_name:
      clean(
        `${billing.firstName ?? ''} ${billing.lastName ?? ''}`,
        NOT_LETTERS,
        60,
      ) || 'Customer',
    billing_address: clean(billing.address, NOT_LETTERS_OR_DIGITS, 150) || city,
    billing_city: city,
    billing_state: state || city,
    billing_zip: '00000',
    billing_country:
      clean(billing.country, NOT_LETTERS, 50) || 'United Arab Emirates',
    billing_tel: String(billing.phone ?? '')
      .replace(/[^\d+]/g, '')
      .slice(0, 20),
    billing_email: acceptedEmail(billing.email),
  };
};
