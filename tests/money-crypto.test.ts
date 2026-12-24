import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '@/src/lib/crypto';
import { formatCentsToAmount, parseAmountToCents } from '@/src/lib/money';

describe('money', () => {
  it('parses valid amounts strictly', () => {
    expect(parseAmountToCents('10.00')).toBe(1000);
    expect(parseAmountToCents('0.01')).toBe(1);
    expect(parseAmountToCents('123.4')).toBe(12340);
    expect(formatCentsToAmount(1002)).toBe('10.02');
  });

  it('rejects invalid amounts', () => {
    expect(() => parseAmountToCents('0')).toThrow();
    expect(() => parseAmountToCents('10.001')).toThrow();
    expect(() => parseAmountToCents('abc')).toThrow();
    expect(() => parseAmountToCents('-5.00')).toThrow();
  });
});

describe('crypto', () => {
  it('encrypts and decrypts secrets', () => {
    const secret = '0123456789abcdef0123456789abcdef';
    const encrypted = encryptSecret('my-private-key', secret);
    expect(encrypted).not.toContain('my-private-key');
    expect(decryptSecret(encrypted, secret)).toBe('my-private-key');
  });
});
