import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import { formatCentsToAmount } from '@/src/lib/money';
import {
  describeReceiptDirection,
  describeReceiptMatchState
} from '@/src/lib/admin-display-formatters';
import { readListQuery } from '@/src/lib/list-query';
import type { ReceiptRecord } from '@/src/lib/types';
import { attachReceiptToOrderManually } from '@/src/services/admin-order-action-service';
import { getOrderById, getOrderByOrderNo } from '@/src/services/order-service';
import { RECEIPT_LIST_FILTERS, searchReceipts } from '@/src/services/receipt-service';
import { AdminListPanel, toAdminListFilters, type AdminListColumn } from '../_components/admin-list-panel';

export const dynamic = 'force-dynamic';

type ReceiptsPageSearchParams = {
  q?: string;
  page?: string;
  size?: string;
};

async function attachReceiptAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const receiptId = String(formData.get('receiptId') ?? '');
  const orderNo = String(formData.get('orderNo') ?? '').trim();
  const order = getOrderByOrderNo(database, orderNo);
  if (order) {
    const attached = attachReceiptToOrderManually(database, receiptId, order.id);
    createLogger('AdminReceiptAction').warn(
      attached ? 'Receipt attached to order manually' : 'Receipt manual attach ignored',
      { receiptId, orderNo, orderStatus: order.status }
    );
  } else {
    createLogger('AdminReceiptAction').warn('Receipt manual attach failed: order not found', {
      receiptId,
      orderNo
    });
  }
  redirect('/admin/receipts');
}

function buildReceiptColumns(
  matchedOrderNoById: Map<string, string>
): AdminListColumn<ReceiptRecord>[] {
  return [
    {
      key: 'accountLogId',
      header: 'account_log_id',
      cellClassName: 'wopay-cell-mono',
      render: (receipt) => receipt.accountLogId
    },
    {
      key: 'direction',
      header: '方向',
      render: (receipt) => describeReceiptDirection(receipt.direction)
    },
    {
      key: 'amount',
      header: '金额',
      cellClassName: 'wopay-amount',
      render: (receipt) => formatCentsToAmount(receipt.amountCents)
    },
    { key: 'transDt', header: '入账时间', render: (receipt) => receipt.transDt },
    { key: 'receiptType', header: '类型', render: (receipt) => receipt.receiptType ?? '—' },
    {
      key: 'matchState',
      header: '匹配状态',
      render: (receipt) => {
        const matchStateBadge = describeReceiptMatchState(receipt.matchState);
        return (
          <span className="wopay-row-actions">
            <span className="wopay-badge" data-tone={matchStateBadge.tone}>
              {matchStateBadge.label}
            </span>
            {receipt.archivedAt ? (
              <span className="wopay-badge" data-tone="neutral">
                已归档
              </span>
            ) : null}
          </span>
        );
      }
    },
    {
      key: 'matchedOrder',
      header: '匹配订单 / 人工关联',
      render: (receipt) => {
        const canAttachManually =
          !receipt.archivedAt &&
          (receipt.matchState === 'orphan' || receipt.matchState === 'ambiguous');
        const matchedOrderNo = receipt.matchedOrderId
          ? matchedOrderNoById.get(receipt.matchedOrderId)
          : undefined;
        if (matchedOrderNo) {
          return (
            <Link href={`/admin/orders/${matchedOrderNo}`} className="wopay-table-link">
              {matchedOrderNo}
            </Link>
          );
        }
        if (canAttachManually) {
          return (
            <form action={attachReceiptAction} className="wopay-row-actions">
              <input type="hidden" name="receiptId" value={receipt.id} />
              <input
                name="orderNo"
                className="wopay-input-compact wopay-input-mono"
                placeholder="WP..."
                aria-label="要关联的订单号"
              />
              <button className="wopay-button secondary wopay-button-compact" type="submit">
                关联
              </button>
            </form>
          );
        }
        return <span className="wopay-muted-text">—</span>;
      }
    }
  ];
}

export default async function ReceiptsPage({
  searchParams
}: {
  searchParams: Promise<ReceiptsPageSearchParams>;
}) {
  const params = await searchParams;
  const database = getDatabase();
  const receiptFilters = RECEIPT_LIST_FILTERS;
  const receipts = searchReceipts(
    database,
    readListQuery(
      params,
      undefined,
      receiptFilters.map((filter) => filter.key)
    ),
    receiptFilters
  );
  const matchedOrderNoById = new Map<string, string>();
  for (const receipt of receipts.items) {
    if (receipt.matchedOrderId && !matchedOrderNoById.has(receipt.matchedOrderId)) {
      const order = getOrderById(database, receipt.matchedOrderId);
      if (order) matchedOrderNoById.set(receipt.matchedOrderId, order.orderNo);
    }
  }
  return (
    <>
      <header className="wopay-page-header">
        <span className="wopay-kicker">到账流水</span>
        <h1 className="wopay-heading">支付宝账务流水</h1>
        <p className="wopay-subheading">
          从支付宝同步回来的入账记录，以及自动匹配或人工关联到订单的结果。
        </p>
      </header>
      <AdminListPanel
        title="流水列表"
        description="孤立流水可以在这里输入 pending 或 expired 订单号人工关联；关联到 expired 订单会补发 order.paid。"
        countLabel={(total) => `共 ${total} 条流水`}
        columns={buildReceiptColumns(matchedOrderNoById)}
        list={receipts}
        rowKey={(receipt) => receipt.id}
        search={{
          placeholder: '搜索流水号 / 支付宝订单号 / 商户订单号 / 备注 / 匹配状态 / 匹配订单号'
        }}
        filters={toAdminListFilters(receiptFilters)}
        pagination={{ itemUnit: '条流水' }}
        emptyState={{
          icon: (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.7}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 18V9" />
              <path d="M9.5 18V5" />
              <path d="M15 18v-6" />
              <path d="M20.5 18V8" />
            </svg>
          ),
          title: '还没有到账流水',
          description: 'Worker 轮询支付宝账务流水后，同步到的记录会显示在这里。'
        }}
      />
    </>
  );
}
