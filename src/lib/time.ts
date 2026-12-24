export function nowIso(): string {
  return new Date().toISOString();
}

export function addSeconds(iso: string, seconds: number): string {
  return new Date(new Date(iso).getTime() + seconds * 1000).toISOString();
}

const SHANGHAI_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

export function formatShanghaiDateTime(date: Date): string {
  return SHANGHAI_DATE_TIME_FORMATTER.format(date).replace('T', ' ');
}

export function parseShanghaiDateTimeToIso(value: string): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const hasExplicitZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(normalized);
  const withZone = hasExplicitZone ? normalized : `${normalized}+08:00`;
  const timestampMs = new Date(withZone).getTime();
  if (!Number.isFinite(timestampMs)) return null;
  return new Date(timestampMs).toISOString();
}
