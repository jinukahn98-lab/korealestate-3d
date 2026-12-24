const STALE_DAYS = 45;

export function todayKst(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 날짜가 없거나 45일 넘게 지났으면 오래된 자료다. */
export function isStale(date: string, today = todayKst()): boolean {
  return !date || Date.parse(today) - Date.parse(date) > STALE_DAYS * 86400_000;
}
