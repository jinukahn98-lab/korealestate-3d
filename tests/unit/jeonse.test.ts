import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exactAverage } from '../../scripts/report-rules.mjs';
import { byRate, jeonseView, type JeonsePair } from '../../src/jeonse';
import type { Benchmarks } from '../../src/types';

const marks: Benchmarks = JSON.parse(readFileSync(new URL('../../public/data/benchmarks.json', import.meta.url), 'utf8'));
const pairs = Object.values(marks.regions).flatMap((d) => Object.values(d).flatMap((n) => Object.values(n).flatMap((m) => (m[1] ? [m[1]] : []))));

describe('매매·전세 비교', () => {
  it('반올림한 평균을 다시 나누면 어긋나던 두 단지', () => {
    const old = (p: JeonsePair) => { const v = jeonseView(p); return Math.round((v.deposit / v.price) * 1000) / 10; };
    const miles: JeonsePair = [36.29, 9, 5, 318700, 170750], cube: JeonsePair = [16.68, 3, 6, 28200, 59800];
    expect([old(miles), jeonseView(miles).rate, old(cube), jeonseView(cube).rate]).toEqual([96.6, 96.4, 106.4, 106]);
  });
  it('딱 반에 걸리면 0에서 먼 쪽으로, 음수 차액도 똑같이', () => {
    expect(jeonseView([84, 2, 2, 200100, 100100])).toMatchObject({ price: 10.01, deposit: 5.01, gap: 5 });
    expect(jeonseView([84, 1, 1, 10050, 10000]).gap).toBe(0.01); expect(jeonseView([84, 1, 1, 10000, 10050]).gap).toBe(-0.01); expect(Object.is(jeonseView([84, 1, 1, 10000, 10001]).gap, 0)).toBe(true);
    expect(jeonseView([84, 1, 1, 200000, 100100]).rate).toBe(50.1); expect(jeonseView([84, 1, 1, 200000, 100099]).rate).toBe(50);
    for (const bad of [[84, 0, 3, 0, 9], [84, 3, 3, 9, 0]] as JeonsePair[]) expect(() => jeonseView(bad)).toThrow();
  });
  it('2,074쌍 모두 합계가 정수이고, 비율·차액이 분수로 따로 구한 값의 반올림 범위 안이다', () => {
    expect(pairs.length).toBe(2074);
    for (const p of pairs) {
      const [area, s, r, S, R] = p, v = jeonseView(p); if (!(area > 0 && s >= 3 && r >= 3 && p.slice(1).every(Number.isSafeInteger))) throw new Error(String(p));
      // |비율 - 정확한 비율| <= 0.05%p 를 나눗셈 없이 정수로 확인
      const num = BigInt(R) * BigInt(s), den = BigInt(S) * BigInt(r), t = BigInt(Math.round(v.rate * 10)), e = 2n * num * 1000n - 2n * t * den; if (e >= den || e < -den) throw new Error(`비율 ${p}`);
      const g = BigInt(S) * BigInt(r) - BigInt(R) * BigInt(s), k = BigInt(s) * BigInt(r) * 100n, f = 2n * g - 2n * BigInt(Math.round(v.gap * 100)) * k; if (f > k || f < -k) throw new Error(`차액 ${p}`);
    }
  });
  it('순위는 반올림하지 않은 비율로 가린다', () => expect([[84, 3, 3, 300000, 180001], [84, 3, 3, 300000, 180002]].sort((a, b) => byRate(a as JeonsePair, b as JeonsePair))[0][4]).toBe(180002));
});

it('단지 줄 평균은 같은 거래라고 확인될 때만 바로잡는다', () => {
  const s = (won: number, i: number) => ({ day: `2026-01-0${i + 1}`, price: won / 1e4, area: 84, floor: '1', cancelled: false }), list = [353500, 353600].map(s), row = { fresh: 1, tradeCount: 2, avgPrice: 35.35 };
  const float = Math.round(((35.35 + 35.36) / 2) * 100) / 100; expect(exactAverage({ ...row, avgPrice: float }, list)).toBe(float === 35.36 ? null : 35.36);
  for (const no of [{ fresh: 0 }, { tradeCount: 3 }, { avgPrice: 35.3 }]) expect(exactAverage({ ...row, avgPrice: float, ...no }, list)).toBeNull();
  expect(exactAverage(row, [])).toBeNull();
});
