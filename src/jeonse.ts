/**
 * 한 단지의 매매·전세 비교. 지역 순위표와 단지 상세가 모두 이 함수만 쓴다.
 * 자료에는 반올림하지 않은 만원 합계와 건수만 두고, 평균·비율·차액은 여기서 정수로 계산해 보일 때 한 번만 반올림한다.
 * 반올림한 평균끼리 다시 나누면 순위표와 상세가 최대 0.7%p 어긋났다.
 */

/** 같은 기간, 0.01㎡까지 같은 면적의 [전용㎡, 매매 건수, 전세 건수, 매매 합계(만원), 전세 합계(만원)] */
export type JeonsePair = [area: number, sales: number, rents: number, saleSum: number, rentSum: number];

export interface JeonseView {
  area: number; sales: number; rents: number;
  /** 억, 소수 둘째 자리 */
  price: number; deposit: number; gap: number;
  /** %, 소수 첫째 자리 */
  rate: number;
}

/** 분수를 정수로 반올림한다. 반은 0에서 먼 쪽으로 */
function round(num: bigint, den: bigint): number {
  const a = num < 0n ? -num : num, q = (2n * a + den) / (2n * den);
  return Number(num < 0n ? -q : q);
}

/** 만원 합계의 평균을 억, 소수 둘째 자리로 */
export function meanEok(sum: number, n: number): number {
  if (!(n > 0) || !(sum > 0)) throw new Error('합계가 없음');
  return round(BigInt(sum), BigInt(n) * 100n) / 100;
}

export function jeonseView(p: JeonsePair): JeonseView {
  const [area] = p, [sales, rents, saleSum, rentSum] = p.slice(1).map(BigInt);
  if (sales <= 0n || rents <= 0n || saleSum <= 0n || rentSum <= 0n) throw new Error('매매·전세 합계가 없음');
  return {
    area, sales: p[1], rents: p[2],
    price: round(saleSum, sales * 100n) / 100,
    deposit: round(rentSum, rents * 100n) / 100,
    gap: round(saleSum * rents - rentSum * sales, sales * rents * 100n) / 100,
    rate: round(rentSum * sales * 1000n, saleSum * rents) / 10,
  };
}

/** 반올림하지 않은 전세가율이 높은 순. 소수로 뚜렷이 갈리지 않으면 정수로 가린다 */
export function byRate(a: JeonsePair, b: JeonsePair): number {
  const fa = (a[4] * a[1]) / (a[3] * a[2]), fb = (b[4] * b[1]) / (b[3] * b[2]);
  if (Math.abs(fa - fb) > 1e-9 * fa) return fa > fb ? -1 : 1;
  const [, as, ar, aS, aR] = a.map((v, i) => (i ? BigInt(v) : 0n)), [, bs, br, bS, bR] = b.map((v, i) => (i ? BigInt(v) : 0n));
  const x = aR * as * bS * br, y = bR * bs * aS * ar;
  return x > y ? -1 : x < y ? 1 : 0;
}
