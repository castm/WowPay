import fs from 'node:fs';
import path from 'node:path';

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface LogContext {
  [key: string]: unknown;
}

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  DEBUG: 10,
  INFO: 20,
  WARN: 30,
  ERROR: 40
};

const DEFAULT_LOG_FILE_NAME = 'wopay.log';
const DEFAULT_MAX_LOG_FILE_BYTES = 3 * 1024 * 1024;
const DEFAULT_MAX_LOG_FILES = 3;

function parseMinLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL || 'DEBUG').toUpperCase();
  return raw in LEVEL_WEIGHT ? (raw as LogLevel) : 'DEBUG';
}

function parsePositiveInteger(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function shouldWriteConsole(): boolean {
  const raw = process.env.LOG_CONSOLE;
  if (raw !== undefined && raw !== '') {
    return raw === '1' || raw.toLowerCase() === 'true';
  }
  if (process.env.NODE_ENV === 'test') return false;
  return process.env.NODE_ENV !== 'production';
}

function shouldWriteFile(): boolean {
  // 测试默认不落盘，避免污染仓库；显式配置 LOG_DIR 时按配置写入（便于测试日志器本身）
  if (process.env.NODE_ENV === 'test' && !process.env.LOG_DIR) return false;
  return true;
}

function rotateLogFileIfNeeded(
  logFile: string,
  incomingBytes: number,
  maxBytes: number,
  maxFiles: number
): void {
  const logDir = path.dirname(logFile);
  const baseName = path.basename(logFile);
  let entries: string[];
  try {
    entries = fs
      .readdirSync(logDir)
      .filter(
        (name) =>
          name === baseName ||
          (name.startsWith(`${baseName}.`) && /^\d+$/.test(name.slice(baseName.length + 1)))
      );
  } catch {
    return;
  }

  const indexed = entries
    .map((name) => ({ name, index: name === baseName ? 0 : Number(name.slice(baseName.length + 1)) }))
    .sort((left, right) => left.index - right.index);

  // 清理超过保留数量的旧分片
  for (const entry of indexed) {
    if (entry.index >= maxFiles) {
      try {
        fs.rmSync(path.join(logDir, entry.name), { force: true });
      } catch {
        // ignore
      }
    }
  }

  let currentSize = 0;
  try {
    currentSize = fs.statSync(logFile).size;
  } catch {
    return;
  }
  if (currentSize === 0 || currentSize + incomingBytes <= maxBytes) return;

  if (maxFiles <= 1) {
    try {
      fs.rmSync(logFile, { force: true });
    } catch {
      // ignore
    }
    return;
  }

  for (let index = maxFiles - 1; index >= 1; index -= 1) {
    const source = index === 1 ? logFile : path.join(logDir, `${baseName}.${index - 1}`);
    const target = path.join(logDir, `${baseName}.${index}`);
    try {
      if (!fs.existsSync(source)) continue;
      if (fs.existsSync(target)) fs.rmSync(target, { force: true });
      fs.renameSync(source, target);
    } catch {
      // 多进程并发轮转时可能已被其他进程处理，忽略即可
    }
  }
}

function appendLogLine(line: string): void {
  try {
    const logDir = path.resolve(process.cwd(), process.env.LOG_DIR || 'logs');
    const logFile = path.join(logDir, DEFAULT_LOG_FILE_NAME);
    const maxBytes = parsePositiveInteger(
      process.env.WOPAY_LOG_MAX_BYTES,
      DEFAULT_MAX_LOG_FILE_BYTES
    );
    const maxFiles = Math.max(
      1,
      parsePositiveInteger(process.env.WOPAY_LOG_MAX_FILES, DEFAULT_MAX_LOG_FILES)
    );
    fs.mkdirSync(logDir, { recursive: true });
    rotateLogFileIfNeeded(logFile, Buffer.byteLength(line, 'utf8'), maxBytes, maxFiles);
    fs.appendFileSync(logFile, line, 'utf8');
  } catch {
    // 日志文件不可写时静默降级，不能影响业务请求
  }
}

export class Logger {
  private readonly source: string;
  private readonly requestId: string;

  constructor(source: string, requestId?: string) {
    this.source = source;
    this.requestId = requestId || generateRequestId();
  }

  private getCallerLocation(): string {
    const stack = new Error().stack;
    if (!stack) return this.source;
    const lines = stack.split('\n').slice(1);
    for (const line of lines) {
      if (line.includes('logger.ts') || line.includes('logger.js') || line.includes('node:internal')) {
        continue;
      }
      const match = line.match(/(?:\()?(.*):(\d+):(\d+)\)?$/);
      if (match) {
        const filePath = match[1].replace(/\\/g, '/');
        const fileName = filePath.split('/').pop() || this.source;
        if (fileName.startsWith('[') && fileName.endsWith(']')) {
          return this.source;
        }
        return `${fileName}:${match[2]}`;
      }
    }
    return this.source;
  }

  private formatContext(context?: LogContext): string {
    if (!context) return '';
    const serialized = Object.entries(context)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join(' ');
    return serialized ? ` - ${serialized}` : '';
  }

  private write(level: LogLevel, message: string, context?: LogContext): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[parseMinLevel()]) return;
    const timestamp = new Date().toLocaleString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      hour12: false
    });
    const location = this.getCallerLocation();
    const text = `${timestamp} - ${level} - ${this.requestId} - ${location} - ${message}${this.formatContext(context)}\n`;

    if (shouldWriteConsole()) {
      if (level === 'ERROR' || level === 'WARN') {
        process.stderr.write(text);
      } else {
        process.stdout.write(text);
      }
    }
    if (shouldWriteFile()) {
      appendLogLine(text);
    }
  }

  debug(message: string, context?: LogContext): void {
    this.write('DEBUG', message, context);
  }

  info(message: string, context?: LogContext): void {
    this.write('INFO', message, context);
  }

  warn(message: string, context?: LogContext): void {
    this.write('WARN', message, context);
  }

  error(message: string, context?: LogContext): void {
    this.write('ERROR', message, context);
  }

  withRequestId(requestId: string): Logger {
    return new Logger(this.source, requestId);
  }

  getRequestId(): string {
    return this.requestId;
  }
}

export function createLogger(source: string, requestId?: string): Logger {
  return new Logger(source, requestId);
}

export function createServiceLogger(serviceName: string, requestId?: string): Logger {
  return new Logger(serviceName, requestId);
}

export function extractRequestId(headers: Headers): string | undefined {
  return headers.get('x-request-id') || undefined;
}

export function generateRequestId(): string {
  return `req_${Date.now()}_${Math.random().toString(36).substring(2, 12)}`;
}
