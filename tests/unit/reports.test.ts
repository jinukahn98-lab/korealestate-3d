import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { comparableRate, dongRow, excluded, reportPeriod, meanEok } from '../../scripts/report-rules.mjs';
import { reportSpan, reportTarget } from '../../src/districtReport';
import type { DistrictReport, RealAptComplex } from '../../src/types';

const read = (n: string) => JSON.parse(readFileSync(new URL(`../../${n}`, import.meta.url), 'utf8'));
const P = { from: '2025-11-01', to: '2026-10-31' };
let floor = 0;
const sale = (day: string, price: number, area = 84.9, more = {}) => ({ day, price, area, floor: String(++floor), cancelled: false, ...more });
const rent = (day: string, deposit: number, area: number | string = 84.9) => ({ day, deposit, area, floor: String(++floor) });

describe('기간', () => {
  it('신고 기한이 남은 달을 빼고 다 모인 최근 12개월', () => {
    expect(reportPeriod('2026-12-24')).toEqual(P);
    expect(reportPeriod('2026-12-31')).toEqual({ from: '2025-12-01', to: '2026-11-30' });
    expect(reportPeriod('2027-01-14')).toEqual({ from: '2025-12-01', to: '2026-11-30' });
  });

  it('동 평균은 기간 밖·취소·겹친 신고를 빼고 모든 단지의 거래로 센다', () => {
    const a = sale('2025-11-01', 10), names = [{ sales: [a, { ...a }, sale('2026-10-31', 20), sale('2025-10-31', 99), sale('2026-11-01', 99), sale('2026-05-01', 99, 84.9, { cancelled: true })] }, { sales: [sale('2026-05-01', 30, 59.9)] }];
    expect(dongRow('개포동', names, P)).toEqual({ dong: '개포동', avgPrice: '20.0억', trades: '3건', avgArea: '77㎡', count: 3 });
    expect(dongRow('개포동', [{ sales: [sale('2024-05-01', 9)] }], P)).toBeNull();
  });
});

describe('전세가율', () => {
  const three = (v: number, f: typeof sale | typeof rent, area = 84.9) => ['2026-01-01', '2026-02-01', '2026-03-01'].map((d) => f(d, v, area));
  it('면적이 똑같은 매매와 전세가 3건씩 있을 때만, 같은 기간으로', () => {
    expect(comparableRate({ sales: three(10, sale), rents: three(6, rent) }, P)).toMatchObject({ area: 84.9, sales: 3, rents: 3, rate: 60 });
    expect(comparableRate({ sales: three(10, sale), rents: three(6, rent, 59.9) }, P)).toBeNull();
    expect(comparableRate({ sales: three(10, sale), rents: three(6, rent).slice(1) }, P)).toBeNull();
    expect(comparableRate({ sales: three(10, sale), rents: three(6, rent).map((r) => ({ ...r, day: '2025-10-31' })) }, P)).toBeNull();
    // 큰 면적의 매매와 작은 면적의 전세를 섞지 않는다
    expect(comparableRate({ sales: [...three(10, sale), ...three(30, sale, 150)], rents: [...three(6, rent), ...three(3, rent, 30)] }, P)?.rate).toBe(60);
  });

  it('단지가 하나로 확인되지 않으면 넣지 않는다', () => {
    const row = { buildYear: 1999, fresh: 1 }, t = { lots: new Set(['12-0']), years: new Set(['1999']) };
    const e = (over: Record<number, unknown> = {}) => Object.assign(['12', '길 1', 0, 0, 0, 1, 0, 0, 0, 11680100001455, 1], over);
    expect(excluded(row, e(), t, 1)).toBeNull();
    expect(excluded(row, -2, t, 1)).toMatch('섞임');
    expect(excluded(row, 2, t, 1)).toMatch('하나로');
    expect(excluded(row, 0, t, 1)).toMatch('하나로');
    expect(excluded(row, e({ 8: 3 }), t, 1)).toMatch('주소를 함께');
    expect(excluded(row, e({ 9: 0 }), t, 1)).toMatch('단지고유번호');
    expect(excluded(row, e(), t, 2)).toMatch('단지고유번호');
    expect(excluded({ ...row, fresh: 0 }, e(), t, 1)).toMatch('새 자료');
    expect(excluded({ ...row, fresh: 2 }, e(), t, 1)).toMatch('새 자료');
    expect(excluded(row, e(), { ...t, lots: new Set(['12-0', '13-0']) }, 1)).toMatch('지번');
    expect(excluded(row, e(), { ...t, years: new Set(['1999', '2005']) }, 1)).toMatch('건축년도');
    expect(excluded(row, e(), undefined, 1)).toMatch('이름');
  });
});

const apt = (over: Partial<RealAptComplex>) => ({ id: 'a', name: '대우디오빌', region: '서울특별시 강남구', dong: '역삼동', avgPrice: 10, tradeCount: 10, fresh: true, keptWhy: '', mixedCount: 0, standing: 'individual', sameName: 0, ...over }) as RealAptComplex;

describe('이동과 비교', () => {
  const row = { apt: '대우디오빌', dong: '도곡동', jeonseRate: '', price: '', deposit: '' };
  it('지역·동·이름이 똑같은 한 단지로만 보낸다', () => {
    const both = [apt({}), apt({ id: 'b', dong: '도곡동' })];
    expect(reportTarget(both, '서울특별시 강남구', row)?.id).toBe('b');
    expect(reportTarget([both[0]], '서울특별시 강남구', row)).toBeNull();
    expect(reportTarget(both, '서울특별시 서초구', row)).toBeNull();
    expect(reportTarget(both, '서울특별시 강남구', { ...row, dong: undefined })).toBeNull();
    expect(reportTarget(both, '서울특별시 강남구', { ...row, apt: '대우' })).toBeNull();
    expect(reportTarget([...both, apt({ id: 'c', dong: '도곡동' })], '서울특별시 강남구', row)).toBeNull();
    expect(reportTarget([apt({ dong: '도곡동', mixedCount: 2 })], '서울특별시 강남구', row)).toBeNull();
    expect(reportTarget([apt({ dong: '도곡동', standing: 'unresolved', sameName: 2 })], '서울특별시 강남구', row)).toBeNull();
    expect(reportTarget([apt({ dong: '도곡동', fresh: false })], '서울특별시 강남구', row)).toBeNull();
  });

  it('기간 표시: 다시 센 지역은 구간, 아니면 옛 집계의 마지막 계약일', () => {
    expect(reportSpan({ period: P } as DistrictReport, '2026-12-21')).toBe('2025-11 ~ 2026-10');
    expect(reportSpan({} as DistrictReport, '2026-07-21')).toBe('2024년 ~ 2026-07-21');
  });
});

describe('배포하는 리포트', () => {
  const reports: Record<string, DistrictReport> = read('public/data/district-reports.json'), data = read('public/data/sudogwon-apts.json'), book = read('public/data/apt-addresses.json').regions, rep = read('data/reports-report.json');
  const C = Object.fromEntries((data.cols as string[]).map((c, i) => [c, i]));
  const seoul = Object.entries(reports).filter(([k]) => k.startsWith('서울')), rest = Object.entries(reports).filter(([k]) => !k.startsWith('서울'));

  it('서울 25곳은 같은 기간, 나머지 38곳은 옛 집계로 남는다', () => {
    expect([seoul.length, rest.length]).toEqual([25, 38]);
    for (const [, r] of seoul) { expect(r.period).toEqual(P); expect(r.reportDate).toBe('2026-12-24'); expect(r.compared!).toBeLessThanOrEqual(r.total!); }
    for (const [, r] of rest) { expect(r.period).toBeUndefined(); expect(r.reportDate).toBe('2026-07 (2024+ 실거래 집계)'); }
    expect(seoul.reduce((s, [, r]) => s + r.total!, 0)).toBe(7083);
    expect(rep.compared + Object.values(rep.notCompared as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(7083);
  });

  it('순위의 모든 줄이 앱의 확인된 단지 하나로 이어지고, 값이 서로 맞는다', () => {
    let n = 0;
    for (const [region, r] of seoul) {
      const rates = r.topJeonseApts.map((a) => parseFloat(a.jeonseRate));
      expect(rates).toEqual([...rates].sort((a, b) => b - a));
      for (const a of r.topJeonseApts) {
        const hits = data.rows.filter((x: unknown[]) => x[C.region] === region && x[C.dong] === a.dong && x[C.name] === a.apt);
        expect(hits).toHaveLength(1);
        expect(hits[0][C.fresh]).toBe(1);
        const e = book[region][a.dong!][a.apt];
        expect(Array.isArray(e) && !e[8] && typeof e[9] === 'number' && e[9] > 0).toBe(true);
        expect(Math.min(a.sales!, a.rents!)).toBeGreaterThanOrEqual(3);
        expect(Math.abs((parseFloat(a.deposit) / parseFloat(a.price)) * 100 - parseFloat(a.jeonseRate))).toBeLessThan(0.7);
        n++;
      }
    }
    expect(n).toBe(125);
  });

  it('비서울 동 줄은 앱의 같은 옛 집계를 더한 값과 모두 같다', () => {
    let n = 0;
    for (const [region, r] of rest) for (const d of r.dongs) {
      const rows = data.rows.filter((x: unknown[]) => x[C.region] === region && x[C.dong] === d.dong), t = rows.reduce((s: number, x: number[]) => s + x[C.tradeCount], 0);
      expect(t).toBe(parseInt(d.trades, 10));
      expect(Math.abs(rows.reduce((s: number, x: number[]) => s + x[C.tradeCount] * x[C.avgPrice], 0) / t - parseFloat(d.avgPrice))).toBeLessThan(0.1);
      n++;
    }
    expect(n).toBe(338);
  });
});

describe('정확한 반올림', () => {
  it('0.005억에 딱 걸린 평균은 올리고, 소수 계산처럼 0.01억 낮추지 않는다', () => {
    // 만원 합계를 건수로 나눈 값이 정확히 x.xx5억
    for (const [won, want] of [[[10050, 10050], 1.01], [[10349, 10351, 10350], 1.04], [[353500, 353600], 35.36], [[386700, 386800, 386700, 386800], 38.68], [[19, 81], 0.01], [[49, 50], 0], [[10049, 10050], 1]] as [number[], number][])
      expect([won, meanEok(won.map((w) => w / 1e4))]).toEqual([won, want]);
    expect(meanEok([11.05, 11.05], 1)).toBe(11.1);
  });
  it('큰 정수로 다시 센 값과 언제나 같다', () => {
    let seed = 7; const next = () => (seed = (seed * 48271) % 2147483647);
    for (let i = 0; i < 20000; i++) {
      const won = Array.from({ length: 3 + (next() % 9) }, () => 1000 + 50 * (next() % 12000)), sum = won.reduce((a, b) => a + BigInt(b), 0n), n = BigInt(won.length);
      expect(meanEok(won.map((w) => w / 1e4))).toBe(Number((2n * sum + 100n * n) / (200n * n)) / 100);
    }
  });
  it('고친 면적별 값이 실제 자료에 들어 있다', () => {
    const b = JSON.parse(readFileSync(new URL('../../public/data/benchmarks.json', import.meta.url), 'utf8')).regions['서울특별시 강남구'];
    expect(b.도곡동.도곡렉슬[0]).toContainEqual([84, 20, 35.36]); expect(b.개포동.개포래미안포레스트[0]).toContainEqual([102, 4, 38.68]);
    expect(b.대치동.은마[0]).toEqual([[76, 43, 32.84], [84, 23, 37]]);
  });
});
