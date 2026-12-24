import { loadConfig } from '@/src/lib/config';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import { pollAllEnabledAccounts } from '@/src/worker/poller';
import { deliverPendingWebhooks } from '@/src/worker/notifier';
import { getSettings } from '@/src/services/settings-service';

async function runWorkerLoop(): Promise<void> {
  const config = loadConfig();
  const database = getDatabase();
  const logger = createLogger('worker');
  logger.info('Worker started', {
    pollIntervalSeconds: config.pollIntervalSeconds,
    logLevel: (process.env.LOG_LEVEL || 'DEBUG').toUpperCase()
  });
  for (;;) {
    const settings = getSettings(database);
    const intervalSeconds = settings.pollIntervalSeconds || config.pollIntervalSeconds;
    const pollResults = await pollAllEnabledAccounts({ database, config });
    const deliveryResults = await deliverPendingWebhooks({ database });
    const summary = {
      poll: pollResults.filter((result) => result.queried).length,
      newReceipts: pollResults.reduce((sum, result) => sum + result.newReceipts, 0),
      matched: pollResults.reduce((sum, result) => sum + result.matched, 0),
      expired: pollResults.reduce((sum, result) => sum + result.expired, 0),
      webhooks: deliveryResults
    };
    logger.debug('Worker cycle completed', { intervalSeconds, ...summary });
    if (summary.matched > 0 || summary.expired > 0) {
      logger.info('Worker cycle changed orders', summary);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalSeconds * 1000));
  }
}

runWorkerLoop().catch((error) => {
  createLogger('worker').error('Worker fatal error', {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined
  });
  process.exitCode = 1;
});
