import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import { formatCentsToAmount } from '@/src/lib/money';
import {
  describeReceiptDirection,
  describeReceiptMatchState
} from '@/src/lib/admin-display-formatters';
import { attachReceiptToOrderManually } from '@/src/services/admin-order-action-service';
import { getOrderById, getOrderByOrderNo } from '@/src/services/order-service';
import { listReceipts } from '@/src/services/receipt-service';

export const dynamic = 'force-dynamic';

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

export default async function ReceiptsPage() {
  const database = getDatabase();
  const receipts = listReceipts(database);
  const matchedOrderNoById = new Map<string, string>();
  for (const receipt of receipts) {
    if (receipt.matchedOrderId && !matchedOrderNoById.has(receipt.matchedOrderId)) {
      const order = getOrderById(database, receipt.matchedOrderId);
      if (order) matchedOrderNoById.set(order.id, order.orderNo);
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
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>流水列表</h2>
            <p className="wopay-panel-description">
              孤立流水可以在这里输入 pending 或 expired 订单号人工关联；关联到 expired 订单会补发 order.paid。
            </p>
          </div>
          <span className="wopay-panel-count">共 {receipts.length} 条流水</span>
        </div>
        {receipts.length === 0 ? (
          <div className="wopay-empty">
            <span className="wopay-empty-icon" aria-hidden="true">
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
            </span>
            <p className="wopay-empty-title">还没有到账流水</p>
            <p className="wopay-empty-description">
              Worker 轮询支付宝账务流水后，同步到的记录会显示在这里。
            </p>
          </div>
        ) : (
          <div className="wopay-table-scroll">
            <table className="wopay-table wopay-table-wide">
              <thead>
                <tr>
                  <th>account_log_id</th>
                  <th>方向</th>
                  <th>金额</th>
                  <th>入账时间</th>
                  <th>类型</th>
                  <th>匹配状态</th>
                  <th>匹配订单 / 人工关联</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((receipt) => {
                  const matchStateBadge = describeReceiptMatchState(receipt.matchState);
                  const canAttachManually =
                    receipt.matchState === 'orphan' || receipt.matchState === 'ambiguous';
                  const matchedOrderNo = receipt.matchedOrderId
                    ? matchedOrderNoById.get(receipt.matchedOrderId)
                    : undefined;
                  return (
                    <tr key={receipt.id}>
                      <td className="wopay-cell-mono">{receipt.accountLogId}</td>
                      <td>{describeReceiptDirection(receipt.direction)}</td>
                      <td className="wopay-amount">{formatCentsToAmount(receipt.amountCents)}</td>
                      <td>{receipt.transDt}</td>
                      <td>{receipt.receiptType ?? '—'}</td>
                      <td>
                        <span className="wopay-badge" data-tone={matchStateBadge.tone}>
                          {matchStateBadge.label}
                        </span>
                      </td>
                      <td>
                        {matchedOrderNo ? (
                          <Link
                            href={`/admin/orders/${matchedOrderNo}`}
                            className="wopay-table-link"
                          >
                            {matchedOrderNo}
                          </Link>
                        ) : canAttachManually ? (
                          <form action={attachReceiptAction} className="wopay-row-actions">
                            <input type="hidden" name="receiptId" value={receipt.id} />
                            <input
                              name="orderNo"
                              className="wopay-input-compact wopay-input-mono"
                              placeholder="WP..."
                              aria-label="要关联的订单号"
                            />
                            <button
                              className="wopay-button secondary wopay-button-compact"
                              type="submit"
                            >
                              关联
                            </button>
                          </form>
                        ) : (
                          <span className="wopay-muted-text">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
