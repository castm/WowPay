import type { DatabaseSync } from 'node:sqlite';
import {
  descriptorLabels,
  RECEIPT_MATCH_STATE_DESCRIPTORS
} from '@/src/lib/admin-display-formatters';
import { createId } from '@/src/lib/ids';
import {
  archivedFilterDefinition,
  enumSearchExpression,
  queryPaginated,
  type ListFilterDefinition,
  type ListPage,
  type ListQuery
} from '@/src/lib/list-query';
import { nowIso } from '@/src/lib/time';
import type { ReceiptRecord } from '@/src/lib/types';
import type { AlipayAccountLogEntry } from '@/src/lib/alipay';

interface ReceiptRow {
  id: string;
  alipay_account_id: string;
  account_log_id: string;
  alipay_order_no: string | null;
  merchant_order_no: string | null;
  direction: string;
  amount_cents: number;
  trans_dt: string;
  other_account: string | null;
  receipt_type: string | null;
  trans_memo: string | null;
  biz_desc: string | null;
  biz_nos: string | null;
  raw_json: string;
  matched_order_id: string | null;
  match_state: string;
  created_at: string;
  archived_at: string | null;
}

function mapReceiptRow(row: ReceiptRow): ReceiptRecord {
  return {
    id: row.id,
    alipayAccountId: row.alipay_account_id,
    accountLogId: row.account_log_id,
    alipayOrderNo: row.alipay_order_no,
    merchantOrderNo: row.merchant_order_no,
    direction: row.direction,
    amountCents: row.amount_cents,
    transDt: row.trans_dt,
    otherAccount: row.other_account,
    receiptType: row.receipt_type,
    transMemo: row.trans_memo,
    bizDesc: row.biz_desc,
    bizNos: row.biz_nos,
    rawJson: row.raw_json,
    matchedOrderId: row.matched_order_id,
    matchState: row.match_state,
    createdAt: row.created_at,
    archivedAt: row.archived_at ?? null
  };
}

export function insertReceiptIfNew(
  database: DatabaseSync,
  alipayAccountId: string,
  entry: AlipayAccountLogEntry
): { inserted: boolean; receipt: ReceiptRecord | null } {
  const existing = database
    .prepare('SELECT * FROM receipts WHERE account_log_id = ?')
    .get(entry.accountLogId) as ReceiptRow | undefined;
  if (existing) return { inserted: false, receipt: mapReceiptRow(existing) };
  const id = createId('rcp');
  const now = nowIso();
  database
    .prepare(
      `INSERT INTO receipts
       (id, alipay_account_id, account_log_id, alipay_order_no, merchant_order_no, direction, amount_cents,
        trans_dt, other_account, receipt_type, trans_memo, biz_desc, biz_nos, raw_json, matched_order_id, match_state, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'unmatched', ?)`
    )
    .run(
      id,
      alipayAccountId,
      entry.accountLogId,
      entry.alipayOrderNo ?? null,
      entry.merchantOrderNo ?? null,
      entry.direction,
      entry.amountCents,
      entry.transDt,
      entry.otherAccount ?? null,
      entry.type ?? null,
      entry.transMemo ?? null,
      entry.bizDesc ?? null,
      entry.bizNos ?? null,
      JSON.stringify(entry.raw),
      now
    );
  const receipt = database.prepare('SELECT * FROM receipts WHERE id = ?').get(id) as unknown as ReceiptRow;
  return { inserted: true, receipt: mapReceiptRow(receipt) };
}

export function listReceipts(database: DatabaseSync): ReceiptRecord[] {
  const rows = database
    .prepare('SELECT * FROM receipts WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 200')
    .all() as unknown as ReceiptRow[];
  return rows.map(mapReceiptRow);
}

const RECEIPT_MATCH_STATE_SEARCH_LABELS = descriptorLabels(RECEIPT_MATCH_STATE_DESCRIPTORS);

export const RECEIPT_LIST_FILTERS: ListFilterDefinition[] = [
  {
    key: 'match_state',
    label: '匹配状态',
    options: Object.entries(RECEIPT_MATCH_STATE_DESCRIPTORS).map(([value, descriptor]) => ({
      value,
      label: descriptor.label
    })),
    columnSql: 'r.match_state = ?'
  },
  archivedFilterDefinition('r.archived_at')
];

export function searchReceipts(
  database: DatabaseSync,
  query: ListQuery,
  filters: ListFilterDefinition[] = RECEIPT_LIST_FILTERS
): ListPage<ReceiptRecord> {
  return queryPaginated<ReceiptRow, ReceiptRecord>(
    database,
    {
      selectSql: 'SELECT r.*',
      fromSql: 'FROM receipts r',
      orderBySql: 'r.created_at DESC, r.id DESC',
      searchColumns: [
        'r.account_log_id',
        'r.alipay_order_no',
        'r.merchant_order_no',
        'r.trans_memo',
        'r.biz_desc',
        'r.other_account',
        'r.receipt_type',
        enumSearchExpression('r.match_state', RECEIPT_MATCH_STATE_SEARCH_LABELS),
        '(SELECT o.order_no FROM orders o WHERE o.id = r.matched_order_id)',
        '(SELECT ac.name FROM alipay_accounts ac WHERE ac.id = r.alipay_account_id)'
      ],
      filters
    },
    query,
    mapReceiptRow
  );
}

export function getReceiptById(database: DatabaseSync, id: string): ReceiptRecord | null {
  const row = database.prepare('SELECT * FROM receipts WHERE id = ?').get(id) as ReceiptRow | undefined;
  return row ? mapReceiptRow(row) : null;
}

export function updateReceiptMatchState(
  database: DatabaseSync,
  receiptId: string,
  matchState: string,
  matchedOrderId: string | null
): void {
  database
    .prepare('UPDATE receipts SET match_state = ?, matched_order_id = ? WHERE id = ?')
    .run(matchState, matchedOrderId, receiptId);
}
