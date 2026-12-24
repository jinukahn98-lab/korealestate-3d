import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyWeightSimulation, formatMetricValue, isMetricCurrent, isStale, loadApts, loadCore, positive } from '../../src/data';
import { DistrictIndex } from '../../src/districts';
import { groupDevelopments } from '../../src/developments';
import { calculateFairValue } from '../../src/fairValueEngine';
import type { NearbyAnalysis } from '../../src/geoAnalysis';
import { assessRegion, uniqueProjects } from '../../src/scoreQuality';
import type { DevelopmentProject, EnrichedRegion, RealAptComplex, SnapshotPayload } from '../../src/types';
import { evaluateComplex } from '../../src/valuation';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8'));
const geojson = read('korea-sigungu.geojson') as GeoJSON.FeatureCollection;
const snapshot = read('snapshot.json') as SnapshotPayload;

const serve = (files: Record<string, unknown>) =>
  vi.stubGlobal('fetch', async (url: string) => {
    const key = Object.keys(files).find((k) => url.includes(k));
    return key ? new Response(JSON.stringify(files[key])) : new Response('', { status: 404 });
  });
const load = async (snap: SnapshotPayload = snapshot) => {
  serve({ 'korea-sigungu': geojson, 'snapshot.json': snap });
  return (await loadCore()).core;
};
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const project = (id: number, over: Partial<DevelopmentProject> = {}): DevelopmentProject => ({
  id, region: '서울특별시 강남구', project_name: 'GTX-A 개통', project_type: 'gtx', status: 'under-construction', expected_completion: '2028', impact_score: 5, ...over,
});

describe('개발 사업 중복', () => {
  it('같은 사업이 번호만 바꿔 8번 쌓여도 한 사업이고, 가장 나중 행을 남긴다', () => {
    const rows = [35, 1, 2, 3, 4, 5, 6, 7].map((id) => project(id));
    expect(uniqueProjects(rows)).toEqual([project(35)]);
    expect(uniqueProjects([project(1), project(1), project(2, { project_name: 'GTX-A  개통' })]).map((d) => d.id)).toEqual([2]);
    expect(uniqueProjects([project(1), project(2, { project_name: 'GTX-C 개통' }), project(3, { region: '서울특별시 서초구' })])).toHaveLength(3);
  });

  it('실제 자료: 8건으로 센 9개 지역은 고유 사업이 1건이고 지역 값도 1건으로 센다', async () => {
    const core = await load();
    const inflated = core.regions.filter((r) => r.quality.devInflated);
    expect(inflated).toHaveLength(9);
    for (const r of inflated) {
      expect(r.quality).toMatchObject({ devCounted: 8, devUnique: 1, reliable: false });
      expect(r.devCount).toBe(1);
      expect(r.devImpactSum).toBe(r.devProjects[0].impact_score);
    }
    expect(core.development).toHaveLength(136);
    expect(groupDevelopments(core.development)).toHaveLength(12);
  });
});

describe('점수 기준일', () => {
  const base = { score: 90, factors: { 개발호재: { score: 8, value: '1건' } }, projects: [project(1)], month: '2026-12' };
  it('45일까지는 쓰고, 넘거나 날짜가 없으면 쓰지 않는다', () => {
    const at = (scoredAt: string) => assessRegion({ ...base, scoredAt }, '2026-12-24').reliable;
    expect([at('2026-11-09 08:00'), at('2026-11-08 08:00'), at('')]).toEqual([true, false, false]);
    expect(assessRegion({ ...base, scoredAt: '2026-12-20', score: null }, '2026-12-24').reliable).toBe(false);
  });
  it('최신이라도 중복 집계된 점수는 쓰지 않는다', () => {
    const q = assessRegion({ ...base, scoredAt: '2026-12-20', factors: { 개발호재: { score: 8, value: '8건' } } }, '2026-12-24');
    expect(q).toMatchObject({ reliable: false, reasons: ['개발호재를 8건으로 셌지만 고유 사업은 1건'] });
  });
  it('월간 시세는 그 달 마지막 날부터 센다', () => {
    const stale = (month: string) => assessRegion({ ...base, scoredAt: '2026-12-20', month }, '2026-12-14').monthlyStale;
    expect([stale('2026-10'), stale('2026-09'), stale('')]).toEqual([false, true, true]);
    expect(isStale('2026-07-30', '2026-12-24')).toBe(true);
  });
  it('점수가 새로 계산돼도 월간 시세가 오래됐거나 없으면 쓰지 않는다', () => {
    const at = (month: string) => assessRegion({ ...base, scoredAt: '2026-12-20', month }, '2026-12-24');
    expect(at('2026-07')).toMatchObject({ reliable: false, monthlyStale: true, reasons: ['월간 시세가 2026-07까지'] });
    expect(at('')).toMatchObject({ reliable: false, reasons: ['월간 시세 없음'] });
    expect(at('2026-11').reliable).toBe(true);
  });
  it('점수 0과 거래 0은 값이고, 빠진 것은 없음이다', async () => {
    const r0 = snapshot.regions[0];
    const month = (trade_count: number | null) => ({ [r0.region]: { latest: { year_month: '2026-07', avg_price: 10, trade_count, avg_jeonse_deposit: null, jeonse_rate: null }, history: [] } });
    const one = async (n: number | null) => (await load({ ...snapshot, regions: [r0], monthly: month(n) })).regions[0];
    expect(formatMetricValue(await one(0), 'volume')).toBe('0건');
    expect(formatMetricValue(await one(null), 'volume')).toBe('—');
  });
  it('실제 자료: 78개 지역 모두 의견을 내지 않고, 원본 점수는 그대로 두며, 가중치를 바꿔도 등급이 생기지 않는다', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T03:00:00Z'), toFake: ['Date'] });
    const { regions } = await load();
    expect(regions).toHaveLength(78);
    const raw = new Map(snapshot.regions.map((r) => [r.region, r.total_score]));
    applyWeightSimulation(regions, { 개발호재: 2.8, 가격모멘텀: 2.8 });
    for (const r of regions) {
      expect(r).toMatchObject({ gradeKey: 'hold', gradeLabel: '판단 보류', score: raw.get(r.region), rank: null });
      for (const m of ['score', 'momentum'] as const) expect(isMetricCurrent(r, m)).toBe(false);
      // 공식 파일로 새로 계산한 서울만 시세가 지금 값이다
      for (const m of ['price', 'jeonse', 'volume'] as const) expect(isMetricCurrent(r, m)).toBe(r.region.startsWith('서울특별시 '));
    }
    // 점수 순서가 새지 않게 이름순으로 둔다
    expect(regions.map((r) => r.region)).toEqual([...regions.map((r) => r.region)].sort((a, b) => a.localeCompare(b, 'ko')));
  });
  it('원본이 새로 계산되고 중복이 없으면 의견이 다시 나온다', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-30T00:00:00Z'), toFake: ['Date'] });
    const { regions } = await load();
    expect(regions.filter((r) => r.quality.reliable)).toHaveLength(55); // 다른 지역 거래로 계산한 12곳도 뺀다
    expect(regions.find((r) => r.region === '서울특별시 강남구')!.gradeKey).toBe('hold');
  });
});

describe('서울 월간 시세', () => {
  const seoul = Object.entries(snapshot.monthly).filter(([k]) => k.startsWith('서울특별시 '));
  it('25개 구 모두 12개월이 빠짐없고, 전세가율이 두 평균과 맞으며, 다른 지역은 그대로다', () => {
    expect(seoul).toHaveLength(25);
    for (const [, { latest, history }] of seoul) {
      expect(history.map((h) => h.year_month)).toEqual(seoul[0][1].history.map((h) => h.year_month));
      expect(history).toHaveLength(12);
      expect(latest).toEqual(history.at(-1));
      for (const h of history) {
        expect(h.avg_price! > 0 && h.trade_count! > 0 && h.avg_jeonse_deposit! > 0).toBe(true);
        expect(h.jeonse_rate).toBeCloseTo((h.avg_jeonse_deposit! * 100) / h.avg_price!, 1);
      }
    }
    expect(Object.entries(snapshot.monthly).filter(([k]) => !k.startsWith('서울')).every(([, m]) => m.latest.year_month <= '2026-07')).toBe(true);
  });
  it('기준일·출처와 덜 신고된 달을 밝힌다', () => {
    expect(snapshot.monthlySource).toMatchObject({ date: '2026-12-24', partialMonth: '2026-11', license: '이용허락범위 제한 없음' });
    expect(seoul[0][1].latest.year_month).toBe('2026-11');
  });
});

describe('빈 값', () => {
  it('0·빈칸·글자는 없음으로 읽는다', () => {
    expect([0, '', null, undefined, 'x', -1, 3].map(positive)).toEqual([null, null, null, null, null, null, 3]);
  });
  it('단지의 0 세대·0 전세·빈 면적은 null 이다', async () => {
    serve({ 'sudogwon-apts': { rows: [['은마', '서울특별시 강남구', '대치동', 127.06, 37.49, 1979, 20, '', '2026-07-01', 21, 3, 0, 0, 0]] } });
    const { apts } = await loadApts(geojson, new DistrictIndex(geojson));
    expect(apts[0]).toMatchObject({ jeonse: null, jeonseRate: null, households: null, latestArea: null });
  });
  it('지역의 빠진 값은 0이 아니라 — 로 보인다', async () => {
    const r0 = snapshot.regions[0];
    const { regions } = await load({
      ...snapshot,
      regions: [{ ...r0, total_score: null, factors: {} }],
      monthly: { [r0.region]: { latest: { year_month: '2026-06', avg_price: null, trade_count: null, avg_jeonse_deposit: null, jeonse_rate: null }, history: [] } },
    });
    expect((['score', 'price', 'jeonse', 'momentum', 'volume'] as const).map((m) => formatMetricValue(regions[0], m))).toEqual(['—', '—', '—', '—', '—']);
  });
});

describe('단지 참고 점수와 참고 가격', () => {
  const analysis = {
    status: 'ready', stations: [], schools: [], parks: [], retail: [], hospitals: [], culture: [], nearestJobs: [], hasElementary300m: false,
    scores: { transit: 60, school: 60, park: 60, retail: 60, hospital: 60, job: 60, total: 60 },
  } as unknown as NearbyAnalysis;
  const apt = (over: Partial<RealAptComplex> = {}): RealAptComplex => ({
    id: '0:x', name: 'x', region: '서울특별시 강남구', dong: '대치동', lng: 127, lat: 37, buildYear: 2010, latestPrice: 20, latestArea: 84, latestDate: '2026-07-01',
    avgPrice: 21, tradeCount: 50, jeonse: 10, jeonseRate: 48, households: null, coordUsable: true, ...over,
  });
  const run = (region: EnrichedRegion | null, a: RealAptComplex) => evaluateComplex({ region, complex: null, realApt: a, analysis });

  it('세대수·층수·전세가 없으면 채우지 않고 빼고, 이유를 남긴다', async () => {
    const r = (await load()).regions[0];
    const v = run(r, apt({ jeonse: null, jeonseRate: null }));
    expect(v.fairValue).toMatchObject({ jeonseRatePct: null, estJeonseEok: null, estGapEok: null, impliedCapRatePct: null });
    expect(v.fairValue.methods.map((m) => [m.key, m.weightPct])).toEqual([['hedonic', 100]]);
    const omitted = v.fairValue.omitted.join('\n');
    for (const word of ['층수', '세대수', '전세 환산', '개발호재', '최근 추세']) expect(omitted).toContain(word);
    expect(v.fairValue.hedonicBreakdown.map((b) => b.label)).not.toContain('층수·조망');
    expect(v.factors.find((f) => f.key === 'product')!.detail).toBe('세대수 미상 · 층수 미상 · 16년차');
  });
  it('믿을 수 없는 지역 점수는 단지 점수에서 빼고 만점도 줄인다', async () => {
    const r = (await load()).regions[0];
    const v = run(r, apt());
    expect(v.factors.find((f) => f.key === 'momentum')!.score).toBeNull();
    expect(v.totalMax).toBe(90);
    const bumped = { ...r, score: 10, factors: { ...r.factors, 개발호재: { score: 0, value: '0건' } } };
    expect(run(bumped, apt()).fairValue.fairPriceEok).toBe(v.fairValue.fairPriceEok);
  });
  it('신뢰도·구간·저평가 판정·등급을 내지 않는다', () => {
    const v = run(null, apt());
    for (const key of ['confidence', 'confidenceLabel', 'verdict', 'fairLowEok', 'fairHighEok']) expect(v.fairValue).not.toHaveProperty(key);
    expect(v).not.toHaveProperty('gradeLabel');
    expect(JSON.stringify(v)).not.toMatch(/매수|저평가|추천/);
  });
  it('기준가의 면적을 모르면 면적 환산도 최근 거래 비교도 하지 않는다', () => {
    const fv = calculateFairValue({ region: null, complex: null, realApt: apt(), analysis }, { targetAreaSqm: 59 });
    expect(fv).toMatchObject({ refAreaSqm: null, targetAreaSqm: null, estPyeongPriceMan: null, comparison: null, basePriceEok: 21 });
    expect(calculateFairValue({ region: null, complex: null, realApt: apt(), analysis }, { askingPriceEok: 25 }).comparison?.compareLabel).toBe('입력한 호가');
  });
});
