import { describe, expect, it } from 'vitest';
import {
  hashAdminPin,
  isValidAdminPin,
  parsePublicHttpsUrl,
  timingSafeEqual,
  verifyAdminPin,
} from '../supabase/functions/_shared/validation';

describe('webhook URL validation (SSRF guard)', () => {
  it('accepts public HTTPS URLs on the default port', () => {
    expect(parsePublicHttpsUrl('https://hooks.example.com/services/abc')?.hostname)
      .toBe('hooks.example.com');
    expect(parsePublicHttpsUrl('https://hooks.example.com:443/x')).not.toBeNull();
    expect(parsePublicHttpsUrl('https://8.8.8.8/hook')).not.toBeNull();
    expect(parsePublicHttpsUrl('https://[2606:4700:4700::1111]/hook')).not.toBeNull();
  });

  it('rejects non-HTTPS, credentials, and non-default ports', () => {
    expect(parsePublicHttpsUrl('http://hooks.example.com/x')).toBeNull();
    expect(parsePublicHttpsUrl('https://user:pass@hooks.example.com/x')).toBeNull();
    expect(parsePublicHttpsUrl('https://hooks.example.com:8443/x')).toBeNull();
    expect(parsePublicHttpsUrl('not a url')).toBeNull();
    expect(parsePublicHttpsUrl('')).toBeNull();
  });

  it('rejects loopback, private, link-local and reserved IPv4 hosts', () => {
    for (const host of [
      '127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.1', '192.168.1.1',
      '169.254.169.254', '100.64.0.1', '0.0.0.0', '198.18.0.1',
      '192.0.2.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '255.255.255.255',
    ]) {
      expect(parsePublicHttpsUrl(`https://${host}/hook`), host).toBeNull();
    }
    // Obfuscated IPv4 spellings are normalized by the URL parser first.
    expect(parsePublicHttpsUrl('https://0x7f000001/hook')).toBeNull();
    expect(parsePublicHttpsUrl('https://2130706433/hook')).toBeNull();
    expect(parsePublicHttpsUrl('https://0177.0.0.1/hook')).toBeNull();
  });

  it('rejects local hostnames and bare intranet names', () => {
    for (const host of [
      'localhost', 'app.localhost', 'printer.local', 'db.internal',
      'ip6-localhost', 'ip6-loopback', 'router.home.arpa', 'metadata',
    ]) {
      expect(parsePublicHttpsUrl(`https://${host}/hook`), host).toBeNull();
    }
  });

  it('rejects non-public IPv6 hosts, including IPv4-mapped forms', () => {
    for (const host of [
      '[::1]', '[::]', '[fe80::1]', '[fd00::1]', '[ff02::1]',
      '[2001:db8::1]', '[::ffff:127.0.0.1]', '[::ffff:10.0.0.1]',
      '[::ffff:169.254.169.254]',
    ]) {
      expect(parsePublicHttpsUrl(`https://${host}/hook`), host).toBeNull();
    }
  });
});

describe('admin PIN hashing', () => {
  const salt = '00112233445566778899aabbccddeeff';

  it('validates PIN shape', () => {
    expect(isValidAdminPin('1234')).toBe(true);
    expect(isValidAdminPin('12345678')).toBe(true);
    expect(isValidAdminPin('123')).toBe(false);
    expect(isValidAdminPin('123456789')).toBe(false);
    expect(isValidAdminPin('12a4')).toBe(false);
  });

  it('hashes with PBKDF2 and verifies the right PIN only', async () => {
    const stored = await hashAdminPin('4821', salt, 1_000);
    expect(stored).toMatch(/^pbkdf2-sha256\$1000\$[0-9a-f]{64}$/);
    await expect(verifyAdminPin('4821', stored, salt))
      .resolves.toEqual({ ok: true, needsUpgrade: true }); // below current iterations
    await expect(verifyAdminPin('4822', stored, salt))
      .resolves.toEqual({ ok: false, needsUpgrade: false });
    await expect(verifyAdminPin('4821', stored, 'ffeeddccbbaa99887766554433221100'))
      .resolves.toMatchObject({ ok: false });
  });

  it('still verifies legacy SHA-256 hashes and flags them for upgrade', async () => {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`4821:${salt}`),
    );
    const legacy = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    await expect(verifyAdminPin('4821', legacy, salt))
      .resolves.toEqual({ ok: true, needsUpgrade: true });
    await expect(verifyAdminPin('0000', legacy, salt))
      .resolves.toEqual({ ok: false, needsUpgrade: false });
  });

  it('rejects malformed stored hashes instead of throwing', async () => {
    await expect(verifyAdminPin('4821', 'pbkdf2-sha256$abc$', salt))
      .resolves.toEqual({ ok: false, needsUpgrade: false });
    await expect(verifyAdminPin('4821', 'garbage', salt))
      .resolves.toMatchObject({ ok: false });
  });
});

describe('timingSafeEqual', () => {
  it('compares equal and unequal strings', () => {
    expect(timingSafeEqual('abc123', 'abc123')).toBe(true);
    expect(timingSafeEqual('abc123', 'abc124')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(timingSafeEqual('', '')).toBe(true);
  });
});
