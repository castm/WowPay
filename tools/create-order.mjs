import crypto from 'node:crypto';

const rawBaseUrl = (process.env.WOPAY_BASE_URL || 'http://localhost:3100').replace(/\/+$/, '');
const basePath = (process.env.NEXT_PUBLIC_WOPAY_BASE_PATH || '').replace(/\/+$/, '');
const baseUrl = `${rawBaseUrl}${basePath}`;
const appId = process.env.WOPAY_APP_ID;
const appSecret = process.env.WOPAY_APP_SECRET;
const method = 'POST';
const path = '/api/v1/orders';
const outTradeNo = process.env.WOPAY_OUT_TRADE_NO || `TRIAL_${Date.now()}`;
const amount = process.env.WOPAY_AMOUNT || '0.10';
const rawBody = JSON.stringify({
  out_trade_no: outTradeNo,
  amount
});
const timestamp = String(Math.floor(Date.now() / 1000));
const nonce = crypto.randomUUID();
const bodyHash = crypto.createHash('sha256').update(rawBody, 'utf8').digest('hex');
const canonical = [method, path, timestamp, nonce, bodyHash].join('\n');
const signature = crypto.createHmac('sha256', appSecret).update(canonical, 'utf8').digest('hex');

const response = await fetch(`${baseUrl}${path}`, {
  method,
  headers: {
    'Content-Type': 'application/json',
    'X-WoPay-App-Id': appId,
    'X-WoPay-Timestamp': timestamp,
    'X-WoPay-Nonce': nonce,
    'X-WoPay-Signature': signature
  },
  body: rawBody
});
console.log(response.status, await response.text());
