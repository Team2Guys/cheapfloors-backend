import { ccavenueBillingParams, refusedBillingField } from './ccavenue-billing';

const billing = {
  firstName: 'Test',
  lastName: 'Customer',
  email: 'test@example.com',
  phone: '+971501234567',
  address: 'Villa 12',
  city: 'Al Barsha',
  emirate: 'Dubai',
  country: 'United Arab Emirates',
};

describe('ccavenueBillingParams', () => {
  it('leaves ordinary details as they are', () => {
    expect(ccavenueBillingParams(billing)).toEqual({
      billing_name: 'Test Customer',
      billing_address: 'Villa 12',
      billing_city: 'Al Barsha',
      billing_state: 'Dubai',
      billing_zip: '00000',
      billing_country: 'United Arab Emirates',
      billing_tel: '+971501234567',
      billing_email: 'test@example.com',
    });
  });

  it('fits the typed area and address that CCAvenue rejected (CF10390)', () => {
    const params = ccavenueBillingParams({
      ...billing,
      city: 'Barsha Heights (Tecom), Al Thanyah First',
      address: "Za'abeel 2 St, Test Building 1, Barsha Heights (Tecom)",
    });
    expect(params.billing_city).toBe('Barsha Heights Tecom Al');
    expect(params.billing_address).toBe(
      'Zaabeel 2 St Test Building 1 Barsha Heights Tecom',
    );
  });

  it('keeps the longest dropdown area within 30 characters', () => {
    const { billing_city } = ccavenueBillingParams({
      ...billing,
      city: 'JVT - Jumeirah Village Triangle',
    });
    expect(billing_city).toBe('JVT Jumeirah Village Triangle');
  });

  it('cuts one very long word and long text at the limit', () => {
    const params = ccavenueBillingParams({
      ...billing,
      city: 'a'.repeat(45),
      address: 'word '.repeat(60),
      firstName: 'Long '.repeat(20),
    });
    expect(params.billing_city).toHaveLength(30);
    expect(params.billing_address.length).toBeLessThanOrEqual(150);
    expect(params.billing_name.length).toBeLessThanOrEqual(60);
  });

  it('cannot add or break request parameters', () => {
    const params = ccavenueBillingParams({
      ...billing,
      firstName: 'A&amount=1',
      address: 'Villa 1&amount=1.00',
      city: 'X&currency=INR',
      phone: '+97150&amount=1',
      email: 'a&amount=1@example.com',
    });
    for (const value of Object.values(params)) {
      expect(value).not.toMatch(/[&=]/);
    }
  });

  it('leaves out an email CCAvenue may refuse', () => {
    const email = (value: string) =>
      ccavenueBillingParams({ ...billing, email: value }).billing_email;
    expect(email('first.last_1@example.com')).toBe('first.last_1@example.com');
    expect(email('me+shop@example.com')).toBe('');
    expect(email('me@my-company.ae')).toBe('');
  });

  it('uses otherCity for "Other" and falls back when nothing Latin is left', () => {
    expect(
      ccavenueBillingParams({ ...billing, city: 'Other', otherCity: 'Hatta' })
        .billing_city,
    ).toBe('Hatta');

    const arabic = ccavenueBillingParams({
      ...billing,
      firstName: '\u0645\u062d\u0645\u062f',
      lastName: '',
      city: '\u062f\u0628\u064a',
      address: '\u062f\u0628\u064a',
    });
    expect(arabic.billing_name).toBe('Customer');
    expect(arabic.billing_city).toBe('Dubai');
    expect(arabic.billing_address).toBe('Dubai');
  });
});

describe('refusedBillingField', () => {
  it('reads the field from the CCAvenue message', () => {
    expect(
      refusedBillingField('Billing City required parameter missing', 'null'),
    ).toBe('city');
    expect(refusedBillingField(undefined, 'Invalid billing_address')).toBe(
      'address',
    );
  });

  it('is null when no field is named', () => {
    expect(refusedBillingField('null', undefined)).toBeNull();
    expect(refusedBillingField('Insufficient funds')).toBeNull();
  });
});
