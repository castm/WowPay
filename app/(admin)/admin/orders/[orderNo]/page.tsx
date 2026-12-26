import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import { formatCentsToAmount } from '@/src/lib/money';
import {
  describeDeliveryStatus,
  describeEventTypeLabel,
  describeOrderStatus,
  formatDateTimeForDisplay
} from '@/src/lib/admin-display-formatters';
import { getAccountById } from '@/src/services/account-service';
import {
  cancelOrderManually,
  markOrderPaidManually
} from '@/src/services/admin-order-action-service';
import {
  listDeliveriesByEventIds,
  listEventsByOrderId
} from '@/src/services/event-service';
import { getOrderByOrderNo } from '@/src/services/order-service';
import { getReceiptById } from '@/src/services/receipt-service';
import { archiveOrderAction, restoreOrderAction } from '../archive-actions';
import { OrderArchiveButton } from '../_components/order-archive-button';

export const dynamic = 'force-dynamic';

async function markPaidAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const orderNo = String(formData.get('orderNo') ?? '');
  const updated = markOrderPaidManually(database, orderNo);
  createLogger('AdminOrderAction').warn(
    updated ? 'Order marked paid manually' : 'Order manual mark paid ignored',
    { orderNo }
  );
  redirect(`/admin/orders/${orderNo}`);
}

async function cancelOrderAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const orderNo = String(formData.get('orderNo') ?? '');
  const updated = cancelOrderManually(database, orderNo);
  createLogger('AdminOrderAction').warn(
    updated ? 'Order canceled manually' : 'Order manual cancel ignored',
    { orderNo }
  );
  redirect(`/admin/orders/${orderNo}`);
}

export default async function OrderDetailPage({
  params
}: {
  params: Promise<{ orderNo: string }>;
}) {
  const { orderNo } = await params;
  const database = getDatabase();
  const order = getOrderByOrderNo(database, orderNo);
  if (!order) notFound();
  const account = getAccountById(database, order.alipayAccountId);
  const receipt = order.matchedReceiptId ? getReceiptById(database, order.matchedReceiptId) : null;
  const events = listEventsByOrderId(database, order.id);
  const deliveries = listDeliveriesByEventIds(
    database,
    events.map((event) => event.eventId)
  );
  const statusBadge = describeOrderStatus(order.status);
  return (
    <>
      <header className="wopay-page-header">
        <Link href="/admin/orders" className="wopay-back-link">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M14.5 5.5 8 12l6.5 6.5" />
          </svg>
          返回订单列表
        </Link>
        <span className="wopay-kicker">订单详情</span>
        <h1 className="wopay-heading wopay-heading-mono">{order.orderNo}</h1>
        {order.archivedAt ? (
          <span className="wopay-badge" data-tone="neutral">
            已归档
          </span>
        ) : null}
      </header>
      <div className="wopay-grid">
        <div className="wopay-card">
          <h3 className="wopay-card-title">订单金额</h3>
          <div className="wopay-stat wopay-stat-accent">
            {formatCentsToAmount(order.amountCents)}
          </div>
          <p className="wopay-card-hint">单位：元</p>
        </div>
        <div className="wopay-card">
          <h3 className="wopay-card-title">订单状态</h3>
          <div>
            <span className="wopay-badge" data-tone={statusBadge.tone}>
              {statusBadge.label}
            </span>
            {order.archivedAt ? (
              <span className="wopay-badge" data-tone="neutral">
                已归档
              </span>
            ) : null}
          </div>
          <p className="wopay-card-hint">支付成功会触发 order.paid 事件</p>
        </div>
        <div className="wopay-card">
          <h3 className="wopay-card-title">支付截止</h3>
          <div className="wopay-stat-plain wopay-cell-mono">
            {formatDateTimeForDisplay(order.payDeadline)}
          </div>
          <p className="wopay-card-hint">建议用户在此时间前完成付款</p>
        </div>
        <div className="wopay-card">
          <h3 className="wopay-card-title">锁到期</h3>
          <div className="wopay-stat-plain wopay-cell-mono">
            {formatDateTimeForDisplay(order.lockExpiresAt)}
          </div>
          <p className="wopay-card-hint">确认窗结束并释放账号锁</p>
        </div>
      </div>
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>订单信息</h2>
            <p className="wopay-panel-description">与业务应用下单请求对应的原始字段。</p>
          </div>
        </div>
        <div className="wopay-table-scroll">
          <table className="wopay-table wopay-table-detail">
            <tbody>
              <tr>
                <th>所属账号</th>
                <td>{account ? account.name : order.alipayAccountId}</td>
              </tr>
              <tr>
                <th>商户订单号</th>
                <td className="wopay-cell-mono">{order.outTradeNo}</td>
              </tr>
              <tr>
                <th>qr_code_url</th>
                <td className="wopay-cell-url">
                  <a href={order.qrCodeUrl} target="_blank" rel="noreferrer" className="wopay-table-link">
                    {order.qrCodeUrl}
                  </a>
                </td>
              </tr>
              <tr>
                <th>创建时间</th>
                <td>{formatDateTimeForDisplay(order.createdAt)}</td>
              </tr>
              <tr>
                <th>支付截止</th>
                <td>{formatDateTimeForDisplay(order.payDeadline)}</td>
              </tr>
              <tr>
                <th>锁到期</th>
                <td>{formatDateTimeForDisplay(order.lockExpiresAt)}</td>
              </tr>
              <tr>
                <th>关闭时间</th>
                <td>{formatDateTimeForDisplay(order.closedAt)}</td>
              </tr>
              <tr>
                <th>支付时间</th>
                <td>{formatDateTimeForDisplay(order.paidAt)}</td>
              </tr>
              <tr>
                <th>归档时间</th>
                <td>{formatDateTimeForDisplay(order.archivedAt)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {order.status === 'pending' ? (
          <div className="wopay-action-row">
            <form action={markPaidAction} className="wopay-inline-form">
              <input type="hidden" name="orderNo" value={order.orderNo} />
              <button className="wopay-button" type="submit">
                手动标记已支付
              </button>
            </form>
            <form action={cancelOrderAction} className="wopay-inline-form">
              <input type="hidden" name="orderNo" value={order.orderNo} />
              <button className="wopay-button secondary" type="submit">
                取消订单
              </button>
            </form>
          </div>
        ) : null}
        {order.status !== 'pending' ? (
          <div className="wopay-action-row">
            {order.archivedAt ? (
              <OrderArchiveButton
                mode="restore"
                orderNo={order.orderNo}
                archiveAction={archiveOrderAction}
                restoreAction={restoreOrderAction}
              />
            ) : (
              <OrderArchiveButton
                mode="archive"
                orderNo={order.orderNo}
                archiveAction={archiveOrderAction}
                restoreAction={restoreOrderAction}
              />
            )}
          </div>
        ) : null}
      </section>
      {receipt ? (
        <section className="wopay-panel">
          <div className="wopay-panel-header">
            <div>
              <h2>命中的流水</h2>
              <p className="wopay-panel-description">与本订单匹配的支付宝账务流水记录。</p>
            </div>
          </div>
          <div className="wopay-table-scroll">
            <table className="wopay-table wopay-table-detail">
              <tbody>
                <tr>
                  <th>account_log_id</th>
                  <td className="wopay-cell-mono">{receipt.accountLogId}</td>
                </tr>
                <tr>
                  <th>金额</th>
                  <td className="wopay-amount">{formatCentsToAmount(receipt.amountCents)}</td>
                </tr>
                <tr>
                  <th>入账时间</th>
                  <td>{receipt.transDt}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>事件与投递</h2>
            <p className="wopay-panel-description">本订单触发的 Webhook 事件及其投递结果。</p>
          </div>
          <span className="wopay-panel-count">共 {events.length} 个事件</span>
        </div>
        {events.length === 0 ? (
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
                <path d="M12 3.5v10" />
                <path d="m8.5 10 3.5 3.5 3.5-3.5" />
                <path d="M4.5 16.5v2A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
              </svg>
            </span>
            <p className="wopay-empty-title">订单尚未触发事件</p>
            <p className="wopay-empty-description">
              订单完成支付、过期或取消后，会在这里列出对应事件与投递记录。
            </p>
          </div>
        ) : (
          <div className="wopay-table-scroll">
            <table className="wopay-table wopay-table-wide">
              <thead>
                <tr>
                  <th>事件 ID</th>
                  <th>事件类型</th>
                  <th>投递状态</th>
                  <th>尝试次数</th>
                  <th>响应码</th>
                </tr>
              </thead>
              <tbody>
                {events.flatMap((event) => {
                  const eventDeliveries = deliveries.filter(
                    (delivery) => delivery.eventId === event.eventId
                  );
                  if (eventDeliveries.length === 0) {
                    return [
                      <tr key={event.id}>
                        <td className="wopay-cell-mono">{event.eventId}</td>
                        <td>{describeEventTypeLabel(event.type)}</td>
                        <td>
                          <span className="wopay-badge" data-tone="neutral">
                            无投递记录
                          </span>
                        </td>
                        <td>—</td>
                        <td>—</td>
                      </tr>
                    ];
                  }
                  return eventDeliveries.map((delivery) => {
                    const deliveryBadge = describeDeliveryStatus(delivery.status);
                    return (
                      <tr key={delivery.id}>
                        <td className="wopay-cell-mono">{event.eventId}</td>
                        <td>{describeEventTypeLabel(event.type)}</td>
                        <td>
                          <span className="wopay-badge" data-tone={deliveryBadge.tone}>
                            {deliveryBadge.label}
                          </span>
                        </td>
                        <td>{delivery.attempts}</td>
                        <td className="wopay-cell-mono">{delivery.lastStatusCode ?? '—'}</td>
                      </tr>
                    );
                  });
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
