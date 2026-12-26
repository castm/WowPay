import Link from 'next/link';
import { getDatabase } from '@/src/lib/db';
import { formatCentsToAmount } from '@/src/lib/money';
import {
  describeOrderStatus,
  formatDateTimeForDisplay
} from '@/src/lib/admin-display-formatters';
import { readListQuery } from '@/src/lib/list-query';
import type { OrderRecord } from '@/src/lib/types';
import type { ArchiveOrderResult, RestoreOrderResult } from '@/src/services/order-archive-service';
import { buildOrderListFilters, searchOrders } from '@/src/services/order-service';
import {
  AdminListPanel,
  toAdminListFilters,
  type AdminListColumn
} from '../_components/admin-list-panel';
import { archiveOrderAction, restoreOrderAction } from './archive-actions';
import { OrderArchiveButton } from './_components/order-archive-button';

export const dynamic = 'force-dynamic';

type OrdersPageSearchParams = {
  q?: string;
  page?: string;
  size?: string;
};

function buildOrderColumns(
  archiveAction: (formData: FormData) => Promise<ArchiveOrderResult>,
  restoreAction: (formData: FormData) => Promise<RestoreOrderResult>
): AdminListColumn<OrderRecord>[] {
  return [
    {
      key: 'orderNo',
      header: '订单号',
      render: (order) => (
        <Link href={`/admin/orders/${order.orderNo}`} className="wopay-table-link">
          {order.orderNo}
        </Link>
      )
    },
    {
      key: 'outTradeNo',
      header: '商户订单号',
      cellClassName: 'wopay-cell-mono',
      render: (order) => order.outTradeNo
    },
    {
      key: 'amount',
      header: '金额',
      cellClassName: 'wopay-amount',
      render: (order) => formatCentsToAmount(order.amountCents)
    },
    {
      key: 'status',
      header: '状态',
      render: (order) => {
        const statusBadge = describeOrderStatus(order.status);
        return (
          <span className="wopay-row-actions">
            <span className="wopay-badge" data-tone={statusBadge.tone}>
              {statusBadge.label}
            </span>
            {order.archivedAt ? (
              <span className="wopay-badge" data-tone="neutral">
                已归档
              </span>
            ) : null}
          </span>
        );
      }
    },
    {
      key: 'payDeadline',
      header: '支付截止',
      render: (order) => formatDateTimeForDisplay(order.payDeadline)
    },
    {
      key: 'lockExpiresAt',
      header: '锁到期',
      render: (order) => formatDateTimeForDisplay(order.lockExpiresAt)
    },
    {
      key: 'closedAt',
      header: '关闭时间',
      render: (order) => formatDateTimeForDisplay(order.closedAt)
    },
    {
      key: 'paidAt',
      header: '支付时间',
      render: (order) => formatDateTimeForDisplay(order.paidAt)
    },
    {
      key: 'actions',
      header: '操作',
      render: (order) => {
        if (order.archivedAt) {
          return (
            <OrderArchiveButton
              mode="restore"
              orderNo={order.orderNo}
              compact
              archiveAction={archiveAction}
              restoreAction={restoreAction}
            />
          );
        }
        if (order.status !== 'pending') {
          return (
            <OrderArchiveButton
              mode="archive"
              orderNo={order.orderNo}
              compact
              archiveAction={archiveAction}
              restoreAction={restoreAction}
            />
          );
        }
        return <span className="wopay-muted-text">—</span>;
      }
    }
  ];
}

export default async function OrdersPage({
  searchParams
}: {
  searchParams: Promise<OrdersPageSearchParams>;
}) {
  const params = await searchParams;
  const database = getDatabase();
  const orderFilters = buildOrderListFilters(database);
  const orders = searchOrders(
    database,
    readListQuery(
      params,
      undefined,
      orderFilters.map((filter) => filter.key)
    ),
    orderFilters
  );
  return (
    <>
      <header className="wopay-page-header">
        <span className="wopay-kicker">订单</span>
        <h1 className="wopay-heading">支付订单</h1>
        <p className="wopay-subheading">
          业务应用下单后生成的收款订单，以及它们的支付截止、锁到期与状态。
        </p>
      </header>
      <AdminListPanel
        title="订单列表"
        description="点击订单号可查看详情、人工标记已支付或取消订单；终态订单可归档，默认从列表隐藏。"
        countLabel={(total) => `共 ${total} 笔订单`}
        columns={buildOrderColumns(archiveOrderAction, restoreOrderAction)}
        list={orders}
        rowKey={(order) => order.id}
        search={{ placeholder: '搜索订单号 / 商户订单号 / 金额 / 状态 / 业务应用' }}
        filters={toAdminListFilters(orderFilters)}
        pagination={{ itemUnit: '笔订单' }}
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
              <path d="M6 3.5h9l3 3V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z" />
              <path d="M14.5 3.5V7H18" />
              <path d="M9 12h6" />
              <path d="M9 16h4" />
            </svg>
          ),
          title: '还没有订单',
          description: '业务应用调用 POST /api/v1/orders 创建订单后，会显示在这里。'
        }}
      />
    </>
  );
}
