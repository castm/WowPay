export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface BadgeDescriptor {
  label: string;
  tone: BadgeTone;
}

function describeWithFallback(
  value: string,
  dictionary: Record<string, BadgeDescriptor>,
  fallbackTone: BadgeTone = 'neutral'
): BadgeDescriptor {
  return dictionary[value] ?? { label: value || '—', tone: fallbackTone };
}

export const ORDER_STATUS_DESCRIPTORS: Record<string, BadgeDescriptor> = {
  pending: { label: '待支付', tone: 'warning' },
  paid: { label: '已支付', tone: 'success' },
  expired: { label: '已过期', tone: 'neutral' },
  canceled: { label: '已取消', tone: 'neutral' },
  cancelled: { label: '已取消', tone: 'neutral' }
};

export function describeOrderStatus(status: string): BadgeDescriptor {
  return describeWithFallback(status, ORDER_STATUS_DESCRIPTORS);
}

export const RECEIPT_MATCH_STATE_DESCRIPTORS: Record<string, BadgeDescriptor> = {
  unmatched: { label: '待匹配', tone: 'warning' },
  matched: { label: '已匹配', tone: 'success' },
  matched_manual: { label: '人工关联', tone: 'success' },
  orphan: { label: '孤立流水', tone: 'warning' },
  ambiguous: { label: '多单冲突', tone: 'danger' },
  ignored_not_income: { label: '非收入或退款已忽略', tone: 'neutral' },
  already_paid: { label: '订单已支付', tone: 'neutral' }
};

export function describeReceiptMatchState(matchState: string): BadgeDescriptor {
  return describeWithFallback(matchState, RECEIPT_MATCH_STATE_DESCRIPTORS);
}

export const DELIVERY_STATUS_DESCRIPTORS: Record<string, BadgeDescriptor> = {
  pending: { label: '待投递', tone: 'warning' },
  retrying: { label: '重试中', tone: 'warning' },
  success: { label: '投递成功', tone: 'success' },
  abandoned: { label: '已放弃', tone: 'danger' }
};

export function describeDeliveryStatus(status: string): BadgeDescriptor {
  return describeWithFallback(status, DELIVERY_STATUS_DESCRIPTORS);
}

export const EVENT_TYPE_LABELS: Record<string, string> = {
  'order.paid': '订单支付成功',
  'order.expired': '订单超时过期',
  'order.canceled': '订单已取消'
};

export function describeEventTypeLabel(eventType: string): string {
  return EVENT_TYPE_LABELS[eventType] ?? eventType;
}

export const RECEIPT_DIRECTION_LABELS: Record<string, string> = {
  收入: '收入',
  支出: '支出'
};

export function describeReceiptDirection(direction: string): string {
  return RECEIPT_DIRECTION_LABELS[direction] ?? (direction || '—');
}

export function describeEnabledState(enabled: boolean): BadgeDescriptor {
  return enabled
    ? { label: '已启用', tone: 'success' }
    : { label: '已停用', tone: 'neutral' };
}

export function maskAppSecret(appSecret: string): string {
  if (appSecret.length <= 10) return '••••••••';
  return `${appSecret.slice(0, 6)}…${appSecret.slice(-4)}`;
}

export function formatFileSizeForDisplay(byteSize: number): string {
  if (byteSize < 1024) return `${byteSize} B`;
  if (byteSize < 1024 * 1024) return `${(byteSize / 1024).toFixed(1)} KB`;
  return `${(byteSize / (1024 * 1024)).toFixed(2)} MB`;
}

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

export function formatDateTimeForDisplay(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return '—';
  const timestamp = new Date(isoTimestamp);
  if (Number.isNaN(timestamp.getTime())) return isoTimestamp;
  return DATE_TIME_FORMATTER.format(timestamp);
}

/** Display labels for a badge descriptor dictionary, keyed by raw value (for search). */
export function descriptorLabels(
  dictionary: Record<string, BadgeDescriptor>
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(dictionary).map(([value, descriptor]) => [value, descriptor.label])
  );
}

export const ENABLED_STATE_SEARCH_LABELS: Record<string, string> = {
  '1': '已启用',
  '0': '已停用'
};