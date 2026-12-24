import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '@/src/lib/logger';

const originalEnv = { ...process.env };
const tempDirs: string[] = [];

function createTempLogDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wopay-logs-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  process.env = { ...originalEnv };
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('logger', () => {
  it('writes WowPortal-style lines to log file in test/runtime', () => {
    const logDir = createTempLogDir();
    process.env.LOG_DIR = logDir;
    process.env.LOG_LEVEL = 'DEBUG';
    delete process.env.LOG_CONSOLE;

    const logger = createLogger('unit-test', 'req_test_1');
    logger.debug('debug message', { a: 1 });
    logger.info('info message', { b: 'x' });
    logger.warn('warn message');
    logger.error('error message', { skipped: undefined });

    const content = fs.readFileSync(path.join(logDir, 'wopay.log'), 'utf8').trimEnd().split('\n');
    expect(content).toHaveLength(4);
    expect(content[0]).toMatch(
      /^\d{4}\/\d{1,2}\/\d{1,2} \d{2}:\d{2}:\d{2} - DEBUG - req_test_1 - logger\.test\.ts:\d+ - debug message - a=1$/
    );
    expect(content[1]).toContain(' - INFO - req_test_1 - ');
    expect(content[1]).toContain(' - info message - b="x"');
    expect(content[2]).toContain(' - WARN - req_test_1 - ');
    expect(content[3]).toContain(' - ERROR - req_test_1 - ');
    expect(content[3]).not.toContain('skipped');
  });

  it('filters DEBUG when LOG_LEVEL=INFO so Info only contains business logs', () => {
    const logDir = createTempLogDir();
    process.env.LOG_DIR = logDir;
    process.env.LOG_LEVEL = 'INFO';

    const logger = createLogger('unit-test');
    logger.debug('should not be written');
    logger.info('business event');

    const content = fs.readFileSync(path.join(logDir, 'wopay.log'), 'utf8');
    expect(content).not.toContain('should not be written');
    expect(content).toContain('business event');
  });

  it('rotates log files keeping at most maxFiles and each file bounded by maxBytes', () => {
    const logDir = createTempLogDir();
    process.env.LOG_DIR = logDir;
    process.env.WOPAY_LOG_MAX_BYTES = '400';
    process.env.WOPAY_LOG_MAX_FILES = '3';
    process.env.LOG_LEVEL = 'INFO';

    const logger = createLogger('rotate');
    for (let index = 0; index < 60; index += 1) {
      logger.info(`line-${index}`, { payload: 'x'.repeat(30) });
    }

    const files = fs
      .readdirSync(logDir)
      .filter((name) => name === 'wopay.log' || /^wopay\.log\.\d+$/.test(name))
      .sort();
    expect(files.length).toBeLessThanOrEqual(3);
    expect(files).toContain('wopay.log');
    for (const file of files) {
      const size = fs.statSync(path.join(logDir, file)).size;
      // 单条日志本身可能超过阈值，但每个文件不应显著超过 maxBytes
      expect(size).toBeLessThan(700);
    }
  });

  it('writes console only when explicitly enabled in local/test mode', () => {
    const logDir = createTempLogDir();
    process.env.LOG_DIR = logDir;
    process.env.LOG_LEVEL = 'INFO';
    process.env.LOG_CONSOLE = '1';

    const writes: string[] = [];
    const originalWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: any, ...args: any[]) => {
      writes.push(String(chunk));
      return true;
    }) as any;
    try {
      createLogger('console').info('hello console');
    } finally {
      process.stdout.write = originalWrite;
    }
    expect(writes.join('')).toContain('hello console');
    expect(fs.readFileSync(path.join(logDir, 'wopay.log'), 'utf8')).toContain('hello console');
  });
});
