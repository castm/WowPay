import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildAccountLogQueryParameters,
  normalizeKeyText,
  signAlipayParameters,
  verifyAlipayResponseSignature
} from '@/src/lib/alipay';

function generateRsaKeyPair() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
}

describe('alipay rsa2 signing', () => {
  it('accepts raw base64 keys without PEM headers', () => {
    const appKeys = generateRsaKeyPair();
    const alipayKeys = generateRsaKeyPair();
    const toRawBase64 = (pem: string) =>
      pem
        .replace(/-----(BEGIN|END) [^-]+-----/g, '')
        .replace(/\s+/g, '');
    const params = buildAccountLogQueryParameters(
      {
        appId: '2021000000000000',
        appPrivateKeyPem: toRawBase64(appKeys.privateKey),
        alipayPublicKeyPem: toRawBase64(alipayKeys.publicKey),
        billUserId: '2088123456789012'
      },
      new Date('2026-12-23T00:00:00Z'),
      new Date('2026-12-23T01:00:00Z'),
      1,
      1000
    );
    expect(params.sign).toBeTruthy();
  });

  it('signs parameters with private key and verifies response signature with public key', () => {
    const appKeys = generateRsaKeyPair();
    const alipayKeys = generateRsaKeyPair();
    const params = buildAccountLogQueryParameters(
      {
        appId: '2021000000000000',
        appPrivateKeyPem: normalizeKeyText(appKeys.privateKey, 'private'),
        alipayPublicKeyPem: normalizeKeyText(alipayKeys.publicKey, 'public'),
        billUserId: '2088123456789012'
      },
      new Date('2026-12-23T00:00:00Z'),
      new Date('2026-12-23T01:00:00Z'),
      1,
      1000
    );
    expect(params.method).toBe('alipay.data.bill.accountlog.query');
    expect(params.sign_type).toBe('RSA2');
    expect(params.sign).toBeTruthy();

    const responsePayload = {
      alipay_data_bill_accountlog_query_response: {
        code: '10000',
        msg: 'Success',
        page_no: '1',
        page_size: '1000',
        total_size: '0'
      }
    };
    const content = JSON.stringify(responsePayload.alipay_data_bill_accountlog_query_response);
    const { createSign } = require('node:crypto');
    const signer = createSign('RSA-SHA256');
    signer.update(content, 'utf8');
    signer.end();
    const sign = signer.sign(alipayKeys.privateKey, 'base64');
    const rawResponse = JSON.stringify({ ...responsePayload, sign });
    expect(verifyAlipayResponseSignature(rawResponse, alipayKeys.publicKey)).toBe(true);
  });
});
