import type { RealAptComplex } from './types';
import { cohortBlock } from './cohort';

export type Direction = 'desc' | 'asc';
export type AptSort = 'trades' | 'price' | 'jeonse' | 'year';
const text = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const aptTie = (a: RealAptComplex, b: RealAptComplex) => text(a.name, b.name) || text(a.region, b.region) || text(a.dong, b.dong) || text(a.id, b.id);
export const direction = (d: Direction) => d === 'asc' ? -1 : 1;

/** Same eligibility as existing comparative price/deal data. Year is a static
 * field, not a current price; an unidentified complex is never ranked. */
export function aptMetric(a: RealAptComplex, sort: Exclude<AptSort, 'jeonse'>): number | null {
  if (a.mixedCount || a.standing !== 'individual') return null;
  if (sort === 'year') return Number.isInteger(a.buildYear) && a.buildYear > 1950 ? a.buildYear : null;
  if (cohortBlock(a)) return null;
  const n = sort === 'price' ? (a.latestPrice > 0 ? a.latestPrice : a.avgPrice) : a.tradeCount;
  return Number.isFinite(n) && (sort === 'price' ? n > 0 : n >= 0) ? n : null;
}
/** Unavailable rows always follow valid values, in a deterministic text order. */
export function orderNumeric(list: readonly RealAptComplex[], value: (a: RealAptComplex) => number | null, d: Direction): RealAptComplex[] {
  const tagged = list.map(a => ({ a, value: value(a) }));
  return tagged.sort((x, y) => {
    const v = x.value, w = y.value, xv = v != null && Number.isFinite(v), yv = w != null && Number.isFinite(w);
    if (xv !== yv) return xv ? -1 : 1;
    return (xv && yv ? direction(d) * (w! - v!) : 0) || aptTie(x.a, y.a);
  }).map(x => x.a);
}
export function ordinalRanks<T>(highFirst: readonly T[], eligible: (a: T) => boolean, key: (a: T) => string, equal: (a: T, b: T) => boolean = () => false): Map<string, number> {
  const ranked = new Map<string, number>();
  let previous: T | undefined, rank = 0;
  highFirst.filter(eligible).forEach((a, i) => {
    if (previous === undefined || !equal(previous, a)) rank = i + 1;
    ranked.set(key(a), rank);
    previous = a;
  });
  return ranked;
}
