/**
 * Pure validation helpers shared by the Edge Functions and the browser UI.
 *
 * This module must stay free of Deno and DOM globals so it can be unit
 * tested under Vitest and bundled by Vite as well as by Supabase.
 */

/** Parse an IPv4 literal into its four octets, or return null. */
function parseIpv4(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    octets.push(value);
  }
  return octets;
}

/** True when an IPv4 address is private, reserved, or otherwise non-public. */
function isNonPublicIpv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127) return true; // "this host", private, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // private 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF special / TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay (deprecated)
  if (a === 192 && b === 168) return true; // private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast and reserved, incl. 255.255.255.255
  return false;
}

/** True when an IPv6 literal (without brackets) is non-public. */
function isNonPublicIpv6(host: string): boolean {
  const lower = host.toLowerCase();
  // IPv4-mapped / compatible forms embed an IPv4 address in the last 32
  // bits. URL parsers normalize the dotted form to hextets
  // (::ffff:127.0.0.1 becomes ::ffff:7f00:1), so accept both spellings.
  const mappedDotted = lower.match(/^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted) {
    const octets = parseIpv4(mappedDotted[1]);
    return octets === null || isNonPublicIpv4(octets);
  }
  const mappedHex = lower.match(/^(?:::ffff:|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = Number.parseInt(mappedHex[1], 16);
    const lo = Number.parseInt(mappedHex[2], 16);
    return isNonPublicIpv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]);
  }
  // Only global unicast 2000::/3 can be a public webhook target. This one
  // range check covers loopback (::1), link-local (fe80::/10), unique-local
  // (fc00::/7), multicast (ff00::/8) and the unspecified address.
  const firstHextet = lower.split(':')[0];
  const first = firstHextet === '' ? 0 : Number.parseInt(firstHextet, 16);
  if (Number.isNaN(first) || (first & 0xe000) !== 0x2000) return true;
  if (lower.startsWith('2001:db8:') || lower === '2001:db8::') return true; // documentation
  if (lower.startsWith('2001:2:')) return true; // benchmarking 2001:2::/48
  return false;
}

/**
 * Validate a user-supplied webhook URL before the server fetches it.
 *
 * Returns the parsed URL only when it is HTTPS on the default port, carries
 * no embedded credentials, and points at a public host. Literal private,
 * loopback, link-local and reserved addresses are rejected in both IPv4
 * and IPv6 form. Note: a public hostname can still resolve to a private
 * address (DNS rebinding); callers must also refuse redirects so a public
 * URL cannot bounce the request somewhere private.
 */
export function parsePublicHttpsUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port !== '' && url.port !== '443') return null;

  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[(.*)\]$/, '$1');
  if (!host) return null;
  if (
    host === 'localhost' ||
    host === 'ip6-localhost' ||
    host === 'ip6-loopback' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return null;
  }

  const ipv4 = parseIpv4(host);
  if (ipv4) return isNonPublicIpv4(ipv4) ? null : url;
  if (host.includes(':')) return isNonPublicIpv6(host) ? null : url;
  // A bare name with no dot (e.g. "metadata") is an intranet-style host.
  if (!host.includes('.')) return null;
  return url;
}

/** Constant-time string comparison for equal-length secrets/hashes. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isValidAdminPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

/**
 * Admin PIN hashing.
 *
 * New hashes use PBKDF2-HMAC-SHA256 (OWASP-recommended iteration count for
 * this algorithm) and are stored as `pbkdf2-sha256$<iterations>$<hex>`.
 * Legacy hashes are a bare SHA-256 hex of `${pin}:${salt}`; they still
 * verify so existing deployments keep working, and `needsUpgrade` tells the
 * caller to re-hash and store the stronger form after a successful check.
 * The salt itself stays in its existing column in both formats.
 */
export const ADMIN_PIN_PBKDF2_ITERATIONS = 600_000;
/** Upper bound accepted from a stored hash, so a corrupt/hostile row
 *  cannot make verification burn unbounded CPU. */
export const ADMIN_PIN_PBKDF2_MAX_ITERATIONS = 2_000_000;
const PBKDF2_PREFIX = 'pbkdf2-sha256$';

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function pbkdf2Hex(pin: string, saltHex: string, iterations: number): Promise<string> {
  const salt = hexToBytes(saltHex);
  if (!salt) throw new Error('invalid salt');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

async function legacySha256Hex(pin: string, saltHex: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${pin}:${saltHex}`),
  );
  return bytesToHex(new Uint8Array(digest));
}

export async function hashAdminPin(
  pin: string,
  saltHex: string,
  iterations: number = ADMIN_PIN_PBKDF2_ITERATIONS,
): Promise<string> {
  if (
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > ADMIN_PIN_PBKDF2_MAX_ITERATIONS
  ) {
    throw new Error('invalid iterations');
  }
  return `${PBKDF2_PREFIX}${iterations}$${await pbkdf2Hex(pin, saltHex, iterations)}`;
}

export async function verifyAdminPin(
  pin: string,
  storedHash: string,
  saltHex: string,
): Promise<{ ok: boolean; needsUpgrade: boolean }> {
  // Fail closed on a corrupt stored row instead of throwing (which would
  // surface as a 500 and skip the failed-attempt lockout accounting).
  if (!hexToBytes(saltHex)) return { ok: false, needsUpgrade: false };
  if (storedHash.startsWith(PBKDF2_PREFIX)) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return { ok: false, needsUpgrade: false };
    const [, iterationsRaw, expected] = parts;
    const iterations = Number(iterationsRaw);
    if (
      !Number.isInteger(iterations) ||
      iterations < 1 ||
      iterations > ADMIN_PIN_PBKDF2_MAX_ITERATIONS ||
      !/^[0-9a-f]{64}$/i.test(expected)
    ) {
      return { ok: false, needsUpgrade: false };
    }
    const actual = await pbkdf2Hex(pin, saltHex, iterations);
    const ok = timingSafeEqual(actual, expected.toLowerCase());
    return { ok, needsUpgrade: ok && iterations < ADMIN_PIN_PBKDF2_ITERATIONS };
  }
  if (!/^[0-9a-f]{64}$/i.test(storedHash)) return { ok: false, needsUpgrade: false };
  const actual = await legacySha256Hex(pin, saltHex);
  const ok = timingSafeEqual(actual, storedHash.toLowerCase());
  return { ok, needsUpgrade: ok };
}
