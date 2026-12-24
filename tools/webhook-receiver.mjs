import http from 'node:http';
import crypto from 'node:crypto';

const port = Number(process.env.WEBHOOK_PORT || 4000);
const appSecret = process.env.WOPAY_APP_SECRET;

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/webhook') {
    res.writeHead(404).end();
    return;
  }
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const eventId = req.headers['x-wopay-event-id'];
    const timestamp = req.headers['x-wopay-timestamp'];
    const signature = req.headers['x-wopay-signature'];
    const expected = crypto
      .createHmac('sha256', appSecret)
      .update(`${eventId}.${timestamp}.${rawBody}`, 'utf8')
      .digest('hex');
    const signatureValid =
      typeof signature === 'string' &&
      signature.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    console.log(
      JSON.stringify(
        {
          receivedAt: new Date().toISOString(),
          signatureValid,
          eventId,
          timestamp,
          body: JSON.parse(rawBody)
        },
        null,
        2
      )
    );
    res
      .writeHead(signatureValid ? 200 : 401, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ ok: signatureValid }));
  });
});
server.listen(port, () => console.log(`webhook receiver listening on http://localhost:${port}/webhook`));
