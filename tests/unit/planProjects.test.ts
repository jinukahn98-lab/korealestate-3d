import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEVELOPMENT_FACTS } from '../../src/developmentFacts';
import { groupDevelopments } from '../../src/developments';
import { sourceOf } from '../../src/engine/sources';
import { DEV_STAGES, PLAN, PLAN_PROJECTS, PLAN_ZONES, areaLabel, distinctPlans, planTitle, plansIn, zoneOf, type PlanProject, type PlanZone } from '../../src/planProjects';
import { UnifiedSearchEngine } from '../../src/searchEngine';

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8'), squash = (s: string) => s.replace(/\s/g, '').replace(/[～∼〜]/g, '~');
const source = read('../fixtures/plan5-p5-6-capital.txt'), regional = read('../fixtures/plan5-p6-8-regions.txt'), CAP = PLAN_PROJECTS.filter((p) => p.zone === '수도권'), raw = groupDevelopments(JSON.parse(read('../../public/data/snapshot.json')).development);
/** 원문 표의 칸을 우리 자료를 보지 않고 따로 뽑는다 */
function rows(part: string): string[] {
  const out: string[] = [];
  for (const line of part.split('\n')) for (const cell of line.trim().split(/\s{2,}/)) { const c = squash(cell).replace(/^‧/, '').replace(/\*+/g, ''); if (c && !/^(사업명|-\d-|※|ㅇ|참고|수도권$|\*)/.test(c)) out.push(c); }
  return out;
}
const between = (a: string, b?: string) => { const i = source.indexOf(a); if (i < 0) throw new Error(a); const from = source.slice(i + a.length), j = b ? from.indexOf(b) : -1; return j < 0 ? from : from.slice(0, j); };
const of = (f: (p: PlanProject) => boolean) => CAP.filter(f).map((p) => squash(planTitle(p))).sort();
const pick = (stage: PlanProject['stage'], kind: PlanProject['kind']) => of((p) => p.stage === stage && p.kind === kind);

describe('제5차 광역교통시행계획 수도권 5~6쪽', () => {
  it('환승센터·환승주차장·추가검토는 원문 칸과 하나도 다르지 않다', () => {
    expect(pick('adopted', '환승센터')).toEqual(rows(between('ㅇ 환승센터(9)', '※')).sort()); expect(pick('adopted', '환승주차장')).toEqual(rows(between('ㅇ 환승주차장(9)')).sort());
    const review = rows(between('※ (추가검토사업)', '* 대장홍대선').split('\n').slice(1).join('\n')).sort(); expect(review.length).toBe(13); expect(pick('review', '광역철도')).toEqual(review); expect(pick('review', '환승센터')).toEqual(['정부과천청사역환승센터']);
    expect(squash(between('ㅇ 광역도로(1)', '- 5 -'))).toContain(pick('adopted', '광역도로')[0]);
  });
  it('광역철도 11개의 이름과 구간이 원문에 그대로 있고, 원문의 구간 수와 같다', () => {
    const part = squash(between('ㅇ 광역철도(11)', '* 국비 투입')), rail = CAP.filter((p) => p.stage === 'adopted' && p.kind === '광역철도'); expect(rail.length).toBe(11);
    for (const p of rail) { expect(part, p.id).toContain(squash(p.name)); expect(part, p.id).toContain(`(${squash(p.route!)})`); }
    expect(part.match(/\([^)]*~[^)]*\)/g)!.sort()).toEqual(rail.map((p) => `(${squash(p.route!)})`).sort()); expect(part.match(/수도권광역급행철도/g)!.length).toBe(3);
  });
  it('조건은 원문 주석 그대로, 별표가 붙은 사업에만', () => {
    const noted = CAP.filter((p) => p.note); expect(noted.map((p) => p.id)).toEqual(['plan5:gwangmyeong-siheung', 'plan5:line2-sinjeong-gimpo', 'plan5:r-daejang-cheongna']); for (const p of noted) expect(squash(source)).toContain(squash(p.note!));
  });
  it('전국 합계와 실은 수를 섞지 않는다', () => {
    expect(Object.values(PLAN.nation.byKind).reduce((a, b) => a + b, 0)).toBe(178); expect([CAP.filter((p) => p.stage === 'adopted').length, CAP.filter((p) => p.stage === 'review').length]).toEqual([30, 14]);
    expect(sourceOf('molit:plan5')).toMatchObject({ use: 'app', rights: 'unverified', url: PLAN.url, asof: PLAN.adoptedOn });
  });
  it('지역은 이름이나 구간에 그 말이 적힌 곳만 붙인다', () => {
    for (const p of PLAN_PROJECTS) for (const a of p.areas) expect(planTitle(p), a).toContain(areaLabel(a).split(' ').pop()!.replace(/(?<=..)[시군구]$/, ''));
    expect(PLAN_PROJECTS.filter((p) => p.name === '수도권 광역급행철도').every((p) => !p.areas.length)).toBe(true);
    expect(plansIn(PLAN_PROJECTS, '경기도 고양시 일산동구').map((p) => p.id)).toEqual(['plan5:goyang-eunpyeong-ilsan']); expect(plansIn(PLAN_PROJECTS, '경기도 양주시').map((p) => p.id)).toEqual(['plan5:r-line3-yangju']); expect(plansIn(PLAN_PROJECTS, '서울특별시 강남구')).toEqual([]);
  });
  it('위치·날짜·점수 칸을 만들지 않는다', () => { for (const p of PLAN_PROJECTS) expect(Object.keys(p).filter((k) => !['id', 'zone', 'stage', 'kind', 'name', 'route', 'page', 'note', 'areas', 'unlike'].includes(k))).toEqual([]); });
});

/** 비수도권 원문을 우리 자료를 보지 않고 권역·단계·종류별로 읽는다. 종류 이름이 줄 가운데 칸에 떨어져 있어 개수로 확인한다 */
function readRegional() {
  const zones: Record<string, { counts: Record<string, number>; adopted: string[]; review: string[] }> = {}; let z = '', stage: 'adopted' | 'review' = 'adopted', page = 6, tail = false; const pages: Record<string, number> = {};
  for (const line of regional.split('\n')) {
    const t = line.replace(/\p{Co}/gu, '').trim(), pg = t.match(/^- (\d) -$/); if (pg) { page = Number(pg[1]) + 1; continue; }
    const zone = t.match(/^(부산‧울산|대구|광주|대전|전주)권$/); if (zone) { z = t.replace('‧', '·'); stage = 'adopted'; zones[z] = { counts: {}, adopted: [], review: [] }; tail = false; continue; }
    if (t.startsWith('※')) { stage = 'review'; tail = false; continue; } if (/^\* /.test(t)) { tail = true; continue; } if (tail || !t || /^구\s*분/.test(t)) continue;
    for (const m of t.matchAll(/(광역철도|광역도로|광역BRT|환승센터|공영차고지)\((\d)\)/g)) zones[z].counts[m[1]] = Number(m[2]);
    for (const cell of t.split('‧').slice(1)) { const c = squash(cell).replace(/\*/g, ''); zones[z][stage].push(c); pages[c] = page; }
    if (/^공영차고지$/.test(t)) { const i = zones[z].adopted.findIndex((c) => c.endsWith('화물자동차')); pages[(zones[z].adopted[i] += '공영차고지')] = page; }
  }
  return { zones, pages };
}
describe('비수도권 6~8쪽', () => {
  const { zones, pages } = readRegional(), at = (z: PlanZone, stage: string) => PLAN_PROJECTS.filter((p) => p.zone === z && p.stage === stage);
  it('권역마다 이름·구간·쪽수가 원문과 하나도 다르지 않다', () => {
    expect(Object.keys(zones)).toEqual(PLAN_ZONES.slice(1)); for (const z of PLAN_ZONES.slice(1)) for (const stage of ['adopted', 'review'] as const) { expect(at(z, stage).map((p) => squash(planTitle(p))).sort(), z + stage).toEqual([...zones[z][stage]].sort()); for (const p of at(z, stage)) expect(p.page, p.id).toBe(pages[squash(planTitle(p))]); }
  });
  it('종류별 수가 원문 괄호의 수와 같고 합은 신규 38, 추가검토 10', () => {
    for (const z of PLAN_ZONES.slice(1)) { const n: Record<string, number> = {}; for (const p of at(z, 'adopted')) n[p.kind] = (n[p.kind] ?? 0) + 1; expect(n, z).toEqual(zones[z].counts); }
    expect(PLAN_ZONES.map((z) => [at(z, 'adopted').length, at(z, 'review').length])).toEqual([[30, 14], [15, 2], [6, 2], [2, 0], [7, 5], [8, 1]]);
    const out = PLAN_PROJECTS.filter((p) => p.zone !== '수도권'), k = (stage: string, kind: string) => out.filter((p) => p.stage === stage && p.kind === kind).length; expect(['광역철도', '광역도로', '광역BRT', '환승센터', '공영차고지'].map((x) => k('adopted', x))).toEqual([10, 8, 5, 10, 5]); expect([k('review', '광역철도'), k('review', '환승센터')]).toEqual([6, 4]);
  });
  it('주석은 별표가 붙은 세 사업에만 원문 그대로', () => {
    const noted = PLAN_PROJECTS.filter((p) => p.zone !== '수도권' && p.note), q = (s: string) => squash(s).replace(/[‘’']/g, "'"); expect(noted.map((p) => p.id)).toEqual(['plan5:gadeok-taehwagang', 'plan5:gwangju-hwasun', 'plan5:hub-iksan-stn']); for (const p of noted) expect(q(regional), p.id).toContain(q(p.note!));
  });
  it('신규 68개는 종류마다 전국 수를 넘지 않고, 계속사업은 세지 않는다', () => { const a = PLAN_PROJECTS.filter((p) => p.stage === 'adopted'); expect(a.length).toBe(68); expect(PLAN.nation.total - a.length).toBe(110); for (const [k, n] of Object.entries(PLAN.nation.byKind)) expect(a.filter((p) => p.kind === k).length, k).toBeLessThanOrEqual(n); });
  it('역 이름만 있으면 지역을 붙이지 않고, 광역시 이름만으로 구에 붙이지 않는다', () => {
    for (const p of PLAN_PROJECTS) if (p.kind === '환승센터' || p.kind === '환승주차장') expect(p.areas, p.id).toEqual([]);
    const ids = (d: string) => plansIn(PLAN_PROJECTS, d).map((p) => p.id); expect(ids('대구광역시 수성구')).toEqual(['plan5:road-nobyeon-oksan']); expect(ids('광주광역시 광산구')).toEqual(['plan5:road-imgok-hwangnyong']); for (const d of ['부산광역시 금정구', '대전광역시 서구', '광주광역시 남구', '대구광역시 북구']) expect(ids(d), d).toEqual([]);
    expect(ids('세종특별자치시 세종특별자치시')).toEqual(['plan5:brt-sejong-osong', 'plan5:brt-sejong-cheonan2', 'plan5:brt-cheongju-sejong']);
    expect(['서울특별시', '경기도 화성시', '경남 창원시 진해구', '대구광역시 수성구', '세종특별자치시'].map(areaLabel)).toEqual(['서울', '화성시', '창원시 진해구', '대구 수성구', '세종']); expect(raw.map((d) => zoneOf(d.regions[0])).filter((z) => z !== '수도권').sort()).toEqual(['대구권', '대전권', '부산·울산권']);
  });
  it('대구 1호선: 기존 항목과 새 연장을 나누고 신규에는 한 번만 센다', () => { const y = PLAN_PROJECTS.filter((p) => p.name.startsWith('대구1호선')); expect(y).toMatchObject([{ route: '금호~동부', unlike: 'daegu-line1-ext', stage: 'adopted' }]); const f = DEVELOPMENT_FACTS.find((x) => x.id === 'daegu-line1-ext')!; expect(f.stage).toBeUndefined(); expect(f.status).toMatch(/안심~하양 구간은 2024년 12월 개통.*따로 실음/); });
  it('GTX-C 는 공식 자료를 출처로 두고 모든 구간이 공사 중이라고 적지 않는다', () => { const c = DEVELOPMENT_FACTS.find((x) => x.id === 'gtx-c')!; expect(c.sources.map((s) => new URL(s.url).host).slice(0, 3)).toEqual(['www.korea.kr', 'gnews.gg.go.kr', 'www.ddm.go.kr']); expect(c.status).toContain('구간마다 공사가 시작됐는지는 확인되지 않음'); });
});

describe('겹치는 사업', () => {
  it('기존 12개와 겹치지 않고, 급행철도 세 줄은 구간이 달라 모두 남는다', () => { expect(raw.length).toBe(12); const d = distinctPlans(PLAN_PROJECTS, raw); expect(d.length).toBe(92); expect(new Set([...d.map((p) => p.id), ...raw.map((x) => x.id)]).size).toBe(104); });
  it('같은 줄이 두 번 오거나 기존 목록에 같은 이름이 생기면 한 번만', () => {
    const [a] = PLAN_PROJECTS; expect(distinctPlans([a, { ...a, id: 'plan5:copy', route: '서울 ～ 화성' }], [])).toEqual([a]); expect(distinctPlans([a, a], [])).toEqual([a]); const hub = PLAN_PROJECTS.find((p) => p.id === 'plan5:hub-guil')!; expect(distinctPlans([hub], [{ id: 'x', name: '구일역환승센터' }])).toEqual([]);
  });
  it('비슷한 이름의 다른 사업은 따로 두고 서로 가리킨다', () => { for (const p of PLAN_PROJECTS) if (p.unlike) expect(DEVELOPMENT_FACTS.some((f) => f.id === p.unlike)).toBe(true); expect(PLAN_PROJECTS.find((p) => p.unlike === 'sinansan-line')).toMatchObject({ stage: 'review', name: '신안산선 대부도 연장' }); });
  it('공사 중은 출처로 확인된 다섯 사업뿐이다', () => { const on = DEVELOPMENT_FACTS.filter((f) => f.stage === 'underway'); expect(on.map((f) => f.id)).toEqual(['gtx-a', 'gtx-c', 'yongsan-ibd', 'sinansan-line', 'daejeon-line2']); expect(on.every((f) => f.level === 'confirmed' && f.sources.length)).toBe(true); expect(DEV_STAGES.map(([k]) => k)).toEqual(['underway', 'adopted', 'review', 'basic', 'prestudy', 'conditional', 'other']); });
});

it('검색에서 계획 사업을 찾고 단계를 함께 보인다', () => {
  const e = new UnifiedSearchEngine({ regions: [], complexes: [], sudogwonApts: [], projects: raw, plans: PLAN_PROJECTS, cheongyak: [] } as never), r = e.search('대부도', 'all'); expect(r.items.map((i) => [i.title, i.meta])).toEqual([['신안산선 대부도 연장', '추가검토']]); expect(e.search('왕숙2', 'all').items[0].title).toBe('수도권 광역급행철도 (교산~왕숙2)');
});
