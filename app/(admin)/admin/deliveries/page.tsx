import { redirect } from 'next/navigation';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import {
  describeDeliveryStatus,
  describeEventTypeLabel,
  formatDateTimeForDisplay
} from '@/src/lib/admin-display-formatters';
import { readListQuery } from '@/src/lib/list-query';
import type { WebhookDeliveryRecord, WebhookEventRecord } from '@/src/lib/types';
import {
  DELIVERY_LIST_FILTERS,
  EVENT_LIST_FILTERS,
  searchDeliveries,
  searchEvents
} from '@/src/services/event-service';
import { redeliverWebhookManually } from '@/src/worker/notifier';
import { AdminListPanel, toAdminListFilters, type AdminListColumn } from '../_components/admin-list-panel';

export const dynamic = 'force-dynamic';

type DeliveriesPageSearchParams = {
  events_q?: string;
  events_page?: string;
  events_size?: string;
  deliveries_q?: string;
  deliveries_page?: string;
  deliveries_size?: string;
};

async function redeliverAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const deliveryId = String(formData.get('id') ?? '');
  redeliverWebhookManually(database, deliveryId);
  createLogger('AdminDeliveryAction').info('Webhook redelivery requested', { deliveryId });
  redirect('/admin/deliveries');
}

const EVENT_COLUMNS: AdminListColumn<WebhookEventRecord>[] = [
  {
    key: 'eventId',
    header: '事件 ID',
    cellClassName: 'wopay-cell-mono',
    render: (event) => event.eventId
  },
  {
    key: 'type',
    header: '事件类型',
    render: (event) => (
      <span className="wopay-row-actions">
        {describeEventTypeLabel(event.type)}
        {event.archivedAt ? (
          <span className="wopay-badge" data-tone="neutral">
            已归档
          </span>
        ) : null}
      </span>
    )
  },
  {
    key: 'appId',
    header: '业务应用',
    cellClassName: 'wopay-cell-mono',
    render: (event) => event.appId
  },
  {
    key: 'createdAt',
    header: '创建时间',
    render: (event) => formatDateTimeForDisplay(event.createdAt)
  }
];

const DELIVERY_COLUMNS: AdminListColumn<WebhookDeliveryRecord>[] = [
  {
    key: 'eventId',
    header: '事件 ID',
    cellClassName: 'wopay-cell-mono',
    render: (delivery) => delivery.eventId
  },
  {
    key: 'url',
    header: '回调 URL',
    cellClassName: 'wopay-cell-url',
    render: (delivery) => delivery.url
  },
  {
    key: 'status',
    header: '投递状态',
    render: (delivery) => {
      const deliveryBadge = describeDeliveryStatus(delivery.status);
      return (
        <span className="wopay-row-actions">
          <span className="wopay-badge" data-tone={deliveryBadge.tone}>
            {deliveryBadge.label}
          </span>
          {delivery.archivedAt ? (
            <span className="wopay-badge" data-tone="neutral">
              已归档
            </span>
          ) : null}
        </span>
      );
    }
  },
  { key: 'attempts', header: '尝试次数', render: (delivery) => delivery.attempts },
  {
    key: 'lastStatusCode',
    header: '最后响应码',
    cellClassName: 'wopay-cell-mono',
    render: (delivery) => delivery.lastStatusCode ?? '—'
  },
  {
    key: 'actions',
    header: '操作',
    render: (delivery) =>
      delivery.archivedAt ? (
        <span className="wopay-muted-text">—</span>
      ) : (
        <form action={redeliverAction} className="wopay-inline-form">
          <input type="hidden" name="id" value={delivery.id} />
          <button className="wopay-button secondary wopay-button-compact" type="submit">
            重新投递
          </button>
        </form>
      )
  }
];

export default async function DeliveriesPage({
  searchParams
}: {
  searchParams: Promise<DeliveriesPageSearchParams>;
}) {
  const params = await searchParams;
  const database = getDatabase();
  const events = searchEvents(
    database,
    readListQuery(
      params,
      'events',
      EVENT_LIST_FILTERS.map((filter) => filter.key)
    ),
    EVENT_LIST_FILTERS
  );
  const deliveries = searchDeliveries(
    database,
    readListQuery(
      params,
      'deliveries',
      DELIVERY_LIST_FILTERS.map((filter) => filter.key)
    ),
    DELIVERY_LIST_FILTERS
  );
  return (
    <>
      <header className="wopay-page-header">
        <span className="wopay-kicker">事件投递</span>
        <h1 className="wopay-heading">Webhook 事件与投递</h1>
        <p className="wopay-subheading">
          订单支付后生成的事件，以及它们向业务应用回调地址投递的结果。
        </p>
      </header>
      <AdminListPanel
        title="事件列表"
        description="每个订单支付成功后都会生成一个 order.paid 事件。"
        countLabel={(total) => `共 ${total} 个事件`}
        columns={EVENT_COLUMNS}
        list={events}
        rowKey={(event) => event.id}
        search={{
          paramPrefix: 'events',
          placeholder: '搜索事件 ID / 事件类型 / 业务应用 / 订单号'
        }}
        filters={toAdminListFilters(EVENT_LIST_FILTERS)}
        pagination={{ paramPrefix: 'events', itemUnit: '个事件' }}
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
              <path d="M12 3.5v10" />
              <path d="m8.5 10 3.5 3.5 3.5-3.5" />
              <path d="M4.5 16.5v2A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
            </svg>
          ),
          title: '还没有事件',
          description: '订单完成支付后，这里会出现 order.paid 事件记录。'
        }}
      />
      <AdminListPanel
        title="投递记录"
        description="投递失败可手动重发，重发会立即重新尝试一次。"
        countLabel={(total) => `共 ${total} 条投递`}
        columns={DELIVERY_COLUMNS}
        list={deliveries}
        rowKey={(delivery) => delivery.id}
        search={{
          paramPrefix: 'deliveries',
          placeholder: '搜索事件 ID / 回调 URL / 投递状态 / 业务应用 / 响应码'
        }}
        filters={toAdminListFilters(DELIVERY_LIST_FILTERS)}
        pagination={{ paramPrefix: 'deliveries', itemUnit: '条投递' }}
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
              <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
            </svg>
          ),
          title: '还没有投递记录',
          description: '事件生成后，Worker 会按业务应用的回调 URL 逐条投递。'
        }}
      />
    </>
  );
}
