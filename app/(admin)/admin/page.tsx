import Link from 'next/link';
import { getDatabase } from '@/src/lib/db';
import { formatCentsToAmount } from '@/src/lib/money';
import {
  describeOrderStatus,
  formatDateTimeForDisplay
} from '@/src/lib/admin-display-formatters';
import { listAccounts } from '@/src/services/account-service';
import { listApps } from '@/src/services/app-service';
import { listOrders } from '@/src/services/order-service';
import { listReceipts } from '@/src/services/receipt-service';
import { listDeliveries, listEvents } from '@/src/services/event-service';

export const dynamic = 'force-dynamic';

const CARD_ICON_PROPS = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
};

export default async function AdminOverviewPage() {
  const database = getDatabase();
  const accounts = listAccounts(database);
  const apps = listApps(database);
  const orders = listOrders(database);
  const receipts = listReceipts(database);
  const events = listEvents(database);
  const deliveries = listDeliveries(database);
  const pendingOrders = orders.filter((order) => order.status === 'pending').length;
  const paidOrders = orders.filter((order) => order.status === 'paid').length;
  const failedDeliveries = deliveries.filter((delivery) => delivery.status !== 'success').length;
  return (
    <>
      <header className="wopay-page-header">
        <span className="wopay-kicker">个人收款事件</span>
        <h1 className="wopay-heading wopay-heading-hero">
          让每一笔到账<span className="wopay-heading-accent">都有回响</span>
        </h1>
        <p className="wopay-subheading">
          WoPay：轮询支付宝账务流水，匹配订单，并以 Webhook 事件广播给已注册的业务应用。
        </p>
      </header>
      <div className="wopay-grid">
        <div className="wopay-card">
          <div className="wopay-card-head">
            <span className="wopay-card-icon" aria-hidden="true">
              <svg {...CARD_ICON_PROPS}>
                <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
                <path d="M2.5 10h19" />
                <path d="M6 15h4" />
              </svg>
            </span>
            <h3 className="wopay-card-title">支付宝账号</h3>
          </div>
          <div className="wopay-stat">{accounts.length}</div>
          <p className="wopay-card-hint">已接入的收款账号数量</p>
        </div>
        <div className="wopay-card">
          <div className="wopay-card-head">
            <span className="wopay-card-icon" aria-hidden="true">
              <svg {...CARD_ICON_PROPS}>
                <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
                <path d="M9 10.5 7 12l2 1.5" />
                <path d="m15 10.5 2 1.5-2 1.5" />
              </svg>
            </span>
            <h3 className="wopay-card-title">业务应用</h3>
          </div>
          <div className="wopay-stat">{apps.length}</div>
          <p className="wopay-card-hint">已注册的 Webhook 接收方</p>
        </div>
        <div className="wopay-card">
          <div className="wopay-card-head">
            <span className="wopay-card-icon" aria-hidden="true">
              <svg {...CARD_ICON_PROPS}>
                <circle cx="12" cy="12" r="8.5" />
                <path d="M12 7.5V12l3 2" />
              </svg>
            </span>
            <h3 className="wopay-card-title">待付订单</h3>
          </div>
          <div className="wopay-stat wopay-stat-accent">{pendingOrders}</div>
          <p className="wopay-card-hint">等待用户完成支付</p>
        </div>
        <div className="wopay-card">
          <div className="wopay-card-head">
            <span className="wopay-card-icon" aria-hidden="true">
              <svg {...CARD_ICON_PROPS}>
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
            </span>
            <h3 className="wopay-card-title">已付订单</h3>
          </div>
          <div className="wopay-stat">{paidOrders}</div>
          <p className="wopay-card-hint">已匹配到账流水并触发事件</p>
        </div>
        <div className="wopay-card">
          <div className="wopay-card-head">
            <span className="wopay-card-icon" aria-hidden="true">
              <svg {...CARD_ICON_PROPS}>
                <path d="M4 18V9" />
                <path d="M9.5 18V5" />
                <path d="M15 18v-6" />
                <path d="M20.5 18V8" />
              </svg>
            </span>
            <h3 className="wopay-card-title">到账流水</h3>
          </div>
          <div className="wopay-stat">{receipts.length}</div>
          <p className="wopay-card-hint">从支付宝同步的入账记录</p>
        </div>
        <div className="wopay-card">
          <div className="wopay-card-head">
            <span className="wopay-card-icon" aria-hidden="true">
              <svg {...CARD_ICON_PROPS}>
                <path d="M12 3.5v10" />
                <path d="m8.5 10 3.5 3.5 3.5-3.5" />
                <path d="M4.5 16.5v2A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
              </svg>
            </span>
            <h3 className="wopay-card-title">事件 / 待处理投递</h3>
          </div>
          <div className="wopay-stat">
            {events.length}
            <span className="wopay-stat-divider">/</span>
            {failedDeliveries}
          </div>
          <p className="wopay-card-hint">事件总数 / 尚未投递成功</p>
        </div>
      </div>
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>最近订单</h2>
            <p className="wopay-panel-description">展示最新创建的 8 笔订单及其匹配状态。</p>
          </div>
          <Link href="/admin/orders" className="wopay-panel-link">
            查看全部订单
          </Link>
        </div>
        {orders.length === 0 ? (
          <div className="wopay-empty">
            <span className="wopay-empty-icon" aria-hidden="true">
              <svg {...CARD_ICON_PROPS}>
                <path d="M6 3.5h9l3 3V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z" />
                <path d="M14.5 3.5V7H18" />
              </svg>
            </span>
            <p className="wopay-empty-title">还没有订单</p>
            <p className="wopay-empty-description">
              业务应用调用下单接口后，订单会出现在这里等待支付与匹配。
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
                </tr>
              </thead>
              <tbody>
                {orders.slice(0, 8).map((order) => {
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
