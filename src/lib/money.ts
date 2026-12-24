const MONEY_PATTERN = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/;

export function parseAmountToCents(rawAmount: string): number {
  const value = rawAmount.trim();
  if (!MONEY_PATTERN.test(value)) {
    throw new Error('INVALID_AMOUNT');
  }
  const [integerPart, fractionalPart = ''] = value.split('.');
  const cents = Number(integerPart) * 100 + Number(fractionalPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new Error('INVALID_AMOUNT');
  }
  return cents;
}

export function formatCentsToAmount(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  const integerPart = Math.floor(absolute / 100);
  const fractionalPart = String(absolute % 100).padStart(2, '0');
  return `${sign}${integerPart}.${fractionalPart}`;
}

export function parseAlipayAmountToCents(rawAmount: string): number {
  const normalized = rawAmount.trim().replace(/^-/, '');
  return parseAmountToCents(normalized);
}
