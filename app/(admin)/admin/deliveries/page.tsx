import { redirect } from 'next/navigation';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import {
  describeDeliveryStatus,
  describeEventTypeLabel,
  formatDateTimeForDisplay
} from '@/src/lib/admin-display-formatters';
import { listDeliveries, listEvents } from '@/src/services/event-service';
import { redeliverWebhookManually } from '@/src/worker/notifier';

export const dynamic = 'force-dynamic';

async function redeliverAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const deliveryId = String(formData.get('id') ?? '');
  redeliverWebhookManually(database, deliveryId);
  createLogger('AdminDeliveryAction').info('Webhook redelivery requested', { deliveryId });
  redirect('/admin/deliveries');
}

export default async function DeliveriesPage() {
  const database = getDatabase();
  const deliveries = listDeliveries(database);
  const events = listEvents(database);
  return (
    <>
      <header className="wopay-page-header">
        <span className="wopay-kicker">事件投递</span>
        <h1 className="wopay-heading">Webhook 事件与投递</h1>
        <p className="wopay-subheading">
          订单支付后生成的事件，以及它们向业务应用回调地址投递的结果。
        </p>
      </header>
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>事件列表</h2>
            <p className="wopay-panel-description">每个订单支付成功后都会生成一个 order.paid 事件。</p>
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
            <p className="wopay-empty-title">还没有事件</p>
            <p className="wopay-empty-description">
              订单完成支付后，这里会出现 order.paid 事件记录。
            </p>
          </div>
        ) : (
          <div className="wopay-table-scroll">
            <table className="wopay-table wopay-table-wide">
              <thead>
                <tr>
                  <th>事件 ID</th>
                  <th>事件类型</th>
                  <th>业务应用</th>
                  <th>创建时间</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id}>
                    <td className="wopay-cell-mono">{event.eventId}</td>
                    <td>{describeEventTypeLabel(event.type)}</td>
                    <td className="wopay-cell-mono">{event.appId}</td>
                    <td>{formatDateTimeForDisplay(event.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>投递记录</h2>
            <p className="wopay-panel-description">投递失败可手动重发，重发会立即重新尝试一次。</p>
          </div>
          <span className="wopay-panel-count">共 {deliveries.length} 条投递</span>
        </div>
        {deliveries.length === 0 ? (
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
                <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
              </svg>
            </span>
            <p className="wopay-empty-title">还没有投递记录</p>
            <p className="wopay-empty-description">
              事件生成后，Worker 会按业务应用的回调 URL 逐条投递。
            </p>
          </div>
        ) : (
          <div className="wopay-table-scroll">
            <table className="wopay-table wopay-table-wide">
              <thead>
                <tr>
                  <th>事件 ID</th>
                  <th>回调 URL</th>
                  <th>投递状态</th>
                  <th>尝试次数</th>
                  <th>最后响应码</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {deliveries.map((delivery) => {
                  const deliveryBadge = describeDeliveryStatus(delivery.status);
                  return (
                    <tr key={delivery.id}>
                      <td className="wopay-cell-mono">{delivery.eventId}</td>
                      <td className="wopay-cell-url">{delivery.url}</td>
                      <td>
                        <span className="wopay-badge" data-tone={deliveryBadge.tone}>
                          {deliveryBadge.label}
                        </span>
                      </td>
                      <td>{delivery.attempts}</td>
                      <td className="wopay-cell-mono">{delivery.lastStatusCode ?? '—'}</td>
                      <td>
                        <form action={redeliverAction} className="wopay-inline-form">
                          <input type="hidden" name="id" value={delivery.id} />
                          <button className="wopay-button secondary wopay-button-compact" type="submit">
                            重新投递
                          </button>
                        </form>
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
