import Link from 'next/link';
import { getDatabase } from '@/src/lib/db';
import { formatCentsToAmount } from '@/src/lib/money';
import {
  describeOrderStatus,
  formatDateTimeForDisplay
} from '@/src/lib/admin-display-formatters';
import { listOrders } from '@/src/services/order-service';

export const dynamic = 'force-dynamic';

export default async function OrdersPage() {
  const database = getDatabase();
  const orders = listOrders(database);
  return (
    <>
      <header className="wopay-page-header">
        <span className="wopay-kicker">订单</span>
        <h1 className="wopay-heading">支付订单</h1>
        <p className="wopay-subheading">
          业务应用下单后生成的收款订单，以及它们的支付截止、锁到期与状态。
        </p>
      </header>
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>订单列表</h2>
            <p className="wopay-panel-description">点击订单号可查看详情、人工标记已支付或取消订单。</p>
          </div>
          <span className="wopay-panel-count">共 {orders.length} 笔订单</span>
        </div>
        {orders.length === 0 ? (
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
                <path d="M6 3.5h9l3 3V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z" />
                <path d="M14.5 3.5V7H18" />
                <path d="M9 12h6" />
                <path d="M9 16h4" />
              </svg>
            </span>
            <p className="wopay-empty-title">还没有订单</p>
            <p className="wopay-empty-description">
              业务应用调用 POST /api/v1/orders 创建订单后，会显示在这里。
            </p>
          </div>
        ) : (
          <div className="wopay-table-scroll">
            <table className="wopay-table wopay-table-wide">
              <thead>
                <tr>
                  <th>订单号</th>
                  <th>商户订单号</th>
                  <th>金额</th>
                  <th>状态</th>
                  <th>支付截止</th>
                  <th>锁到期</th>
                  <th>关闭时间</th>
                  <th>支付时间</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const statusBadge = describeOrderStatus(order.status);
                  return (
                    <tr key={order.id}>
                      <td>
                        <Link href={`/admin/orders/${order.orderNo}`} className="wopay-table-link">
                          {order.orderNo}
                        </Link>
                      </td>
                      <td className="wopay-cell-mono">{order.outTradeNo}</td>
                      <td className="wopay-amount">{formatCentsToAmount(order.amountCents)}</td>
                      <td>
                        <span className="wopay-badge" data-tone={statusBadge.tone}>
                          {statusBadge.label}
                        </span>
                      </td>
                      <td>{formatDateTimeForDisplay(order.payDeadline)}</td>
                      <td>{formatDateTimeForDisplay(order.lockExpiresAt)}</td>
                      <td>{formatDateTimeForDisplay(order.closedAt)}</td>
                      <td>{formatDateTimeForDisplay(order.paidAt)}</td>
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
