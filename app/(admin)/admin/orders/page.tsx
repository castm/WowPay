import Link from 'next/link';
import { getDatabase } from '@/src/lib/db';
import { formatCentsToAmount } from '@/src/lib/money';
import {
  describeOrderStatus,
  formatDateTimeForDisplay
} from '@/src/lib/admin-display-formatters';
import { readListQuery } from '@/src/lib/list-query';
import type { OrderRecord } from '@/src/lib/types';
import { searchOrders } from '@/src/services/order-service';
import { AdminListPanel, type AdminListColumn } from '../_components/admin-list-panel';

export const dynamic = 'force-dynamic';

type OrdersPageSearchParams = {
  q?: string;
  page?: string;
  size?: string;
};

const ORDER_COLUMNS: AdminListColumn<OrderRecord>[] = [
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
        <span className="wopay-badge" data-tone={statusBadge.tone}>
          {statusBadge.label}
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
  }
];

export default async function OrdersPage({
  searchParams
}: {
  searchParams: Promise<OrdersPageSearchParams>;
}) {
  const params = await searchParams;
  const database = getDatabase();
  const orders = searchOrders(database, readListQuery(params));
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
        description="点击订单号可查看详情、人工标记已支付或取消订单。"
        countLabel={(total) => `共 ${total} 笔订单`}
        columns={ORDER_COLUMNS}
        list={orders}
        rowKey={(order) => order.id}
        search={{ placeholder: '搜索订单号 / 商户订单号 / 金额 / 状态 / 业务应用' }}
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
