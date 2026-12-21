import {
  cleanDeliveryLocation,
  isGoogleMapsLink,
  mapsLinkFromCoordinates,
} from './delivery-location';

describe('delivery location', () => {
  it('turns coordinates into a Google Maps link', () => {
    expect(cleanDeliveryLocation('25.2048, 55.2708')).toBe(
      'https://www.google.com/maps?q=25.204800,55.270800',
    );
    expect(mapsLinkFromCoordinates(25.2048493, 55.2707828)).toBe(
      'https://www.google.com/maps?q=25.204849,55.270783',
    );
  });

  it('rejects coordinates that are not on the globe', () => {
    expect(cleanDeliveryLocation('95, 55')).toBeNull();
    expect(cleanDeliveryLocation('25, 181')).toBeNull();
    expect(mapsLinkFromCoordinates(NaN, 55)).toBeNull();
  });

  it('keeps Google Maps links, full and short', () => {
    for (const link of [
      'https://www.google.com/maps?q=25.204800,55.270800',
      'https://www.google.com/maps/place/Dubai+Mall/@25.1972,55.2744,17z',
      'https://maps.app.goo.gl/AbCdEf123',
      'https://goo.gl/maps/AbCdEf123',
      'https://maps.google.com/?q=25.2,55.3',
    ]) {
      expect(isGoogleMapsLink(link)).toBe(true);
      expect(cleanDeliveryLocation(`  ${link} `)).toBe(
        new URL(link).toString(),
      );
    }
  });

  it('drops anything that is not a Google Maps link', () => {
    for (const value of [
      '',
      '   ',
      'near the big mosque',
      'javascript:alert(1)',
      'http://www.google.com/maps?q=25.2,55.3',
      'https://www.google.com/search?q=maps',
      'https://goo.gl/abc123',
      'https://evil.example/maps?q=25.2,55.3',
      'https://www.google.com.evil.example/maps',
      'https://user:pass@www.google.com/maps',
      `https://www.google.com/maps?q=${'1'.repeat(600)}`,
    ]) {
      expect(cleanDeliveryLocation(value)).toBeNull();
    }
    expect(cleanDeliveryLocation(undefined)).toBeNull();
    expect(cleanDeliveryLocation(25.2)).toBeNull();
  });
});
