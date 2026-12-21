// The delivery pin a customer shares at checkout. It is stored, emailed and
// shown in the dashboard as a link, so only two shapes are ever kept:
//   - coordinates ("25.2048,55.2708"), turned into a Google Maps link here
//   - a Google Maps link the customer pasted
// Anything else (another site, a javascript: URL, free text) becomes null.

const MAX_LENGTH = 500;

const GOOGLE_MAPS_HOSTS = [
  'maps.app.goo.gl',
  'goo.gl',
  'maps.google.com',
  'www.google.com',
  'google.com',
  'www.google.ae',
  'google.ae',
  'maps.google.ae',
];

const COORDINATES = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

/** A Google Maps link for a point, or null when it is not on the globe. */
export const mapsLinkFromCoordinates = (
  latitude: number,
  longitude: number,
): string | null => {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return `https://www.google.com/maps?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
};

/** True for an https link to Google Maps (full, short or shared). */
export const isGoogleMapsLink = (value: string): boolean => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    if (!GOOGLE_MAPS_HOSTS.includes(host)) return false;
    // google.com hosts much more than Maps; goo.gl only its /maps short links.
    if (host === 'maps.app.goo.gl' || host.startsWith('maps.')) return true;
    return url.pathname === '/maps' || url.pathname.startsWith('/maps/');
  } catch {
    return false;
  }
};

/** The pin as a Google Maps link, or null when there is none worth keeping. */
export const cleanDeliveryLocation = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_LENGTH) return null;

  const coordinates = trimmed.match(COORDINATES);
  if (coordinates) {
    return mapsLinkFromCoordinates(
      Number(coordinates[1]),
      Number(coordinates[2]),
    );
  }
  return isGoogleMapsLink(trimmed) ? new URL(trimmed).toString() : null;
};
