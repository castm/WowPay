import type { AlipayTestQueryResult } from '@/src/services/alipay-test-query-service';

export type TestQueryPreviewEntry = NonNullable<AlipayTestQueryResult['preview']>[number];

export function encodeTestQueryPreview(entries: TestQueryPreviewEntry[]): string {
  if (entries.length === 0) return '';
  const compactEntries = entries.map((entry) => ({
    id: entry.accountLogId,
    d: entry.direction,
    a: entry.amount,
    t: entry.transDt
  }));
  return Buffer.from(JSON.stringify(compactEntries), 'utf8').toString('base64url');
}

export function decodeTestQueryPreview(encoded: string): TestQueryPreviewEntry[] | null {
  if (!encoded) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed)) return null;
    const entries: TestQueryPreviewEntry[] = [];
    for (const rawItem of parsed) {
      if (!rawItem || typeof rawItem !== 'object') return null;
      const item = rawItem as Record<string, unknown>;
      if (typeof item.id !== 'string' || typeof item.a !== 'string' || typeof item.t !== 'string') {
        return null;
      }
      entries.push({
        accountLogId: item.id,
        direction: typeof item.d === 'string' ? item.d : '',
        amount: item.a,
        transDt: item.t
      });
    }
    return entries;
  } catch {
    return null;
  }
}
