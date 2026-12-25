import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEVELOPMENT_FACTS } from '../../src/developmentFacts';
import { groupDevelopments } from '../../src/developments';
import { sourceOf } from '../../src/engine/sources';
import { DEV_STAGES, PLAN, PLAN_PROJECTS, distinctPlans, planTitle, plansIn, type PlanProject } from '../../src/planProjects';
import { UnifiedSearchEngine } from '../../src/searchEngine';

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8'), squash = (s: string) => s.replace(/\s/g, '').replace(/[～∼〜]/g, '~');
const source = read('../fixtures/plan5-p5-6-capital.txt'), raw = groupDevelopments(JSON.parse(read('../../public/data/snapshot.json')).development);
/** 원문 표의 칸을 우리 자료를 보지 않고 따로 뽑는다 */
function rows(part: string): string[] {
  const out: string[] = [];
  for (const line of part.split('\n')) for (const cell of line.trim().split(/\s{2,}/)) { const c = squash(cell).replace(/^‧/, '').replace(/\*+/g, ''); if (c && !/^(사업명|-\d-|※|ㅇ|참고|수도권$|\*)/.test(c)) out.push(c); }
  return out;
}
const between = (a: string, b?: string) => { const i = source.indexOf(a); if (i < 0) throw new Error(a); const from = source.slice(i + a.length), j = b ? from.indexOf(b) : -1; return j < 0 ? from : from.slice(0, j); };
const of = (f: (p: PlanProject) => boolean) => PLAN_PROJECTS.filter(f).map((p) => squash(planTitle(p))).sort();
const pick = (stage: PlanProject['stage'], kind: PlanProject['kind']) => of((p) => p.stage === stage && p.kind === kind);

describe('제5차 광역교통시행계획 수도권 5~6쪽', () => {
  it('환승센터·환승주차장·추가검토는 원문 칸과 하나도 다르지 않다', () => {
    expect(pick('adopted', '환승센터')).toEqual(rows(between('ㅇ 환승센터(9)', '※')).sort()); expect(pick('adopted', '환승주차장')).toEqual(rows(between('ㅇ 환승주차장(9)')).sort());
    const review = rows(between('※ (추가검토사업)', '* 대장홍대선').split('\n').slice(1).join('\n')).sort(); expect(review.length).toBe(13); expect(pick('review', '광역철도')).toEqual(review); expect(pick('review', '환승센터')).toEqual(['정부과천청사역환승센터']);
    expect(squash(between('ㅇ 광역도로(1)', '- 5 -'))).toContain(pick('adopted', '광역도로')[0]);
  });
  it('광역철도 11개의 이름과 구간이 원문에 그대로 있고, 원문의 구간 수와 같다', () => {
    const part = squash(between('ㅇ 광역철도(11)', '* 국비 투입')), rail = PLAN_PROJECTS.filter((p) => p.stage === 'adopted' && p.kind === '광역철도'); expect(rail.length).toBe(11);
    for (const p of rail) { expect(part, p.id).toContain(squash(p.name)); expect(part, p.id).toContain(`(${squash(p.route!)})`); }
    expect(part.match(/\([^)]*~[^)]*\)/g)!.sort()).toEqual(rail.map((p) => `(${squash(p.route!)})`).sort()); expect(part.match(/수도권광역급행철도/g)!.length).toBe(3);
  });
  it('조건은 원문 주석 그대로, 별표가 붙은 사업에만', () => {
    const noted = PLAN_PROJECTS.filter((p) => p.note); expect(noted.map((p) => p.id)).toEqual(['plan5:gwangmyeong-siheung', 'plan5:line2-sinjeong-gimpo', 'plan5:r-daejang-cheongna']); for (const p of noted) expect(squash(source)).toContain(squash(p.note!));
  });
  it('전국 합계와 실은 수를 섞지 않는다', () => {
    expect(Object.values(PLAN.nation.byKind).reduce((a, b) => a + b, 0)).toBe(178); expect([PLAN_PROJECTS.filter((p) => p.stage === 'adopted').length, PLAN_PROJECTS.filter((p) => p.stage === 'review').length]).toEqual([30, 14]);
    expect(sourceOf('molit:plan5')).toMatchObject({ use: 'app', rights: 'unverified', url: PLAN.url, asof: PLAN.adoptedOn });
  });
  it('지역은 이름이나 구간에 그 말이 적힌 곳만 붙인다', () => {
    for (const p of PLAN_PROJECTS) for (const a of p.areas) expect(planTitle(p), a).toContain(a.split(' ')[1].replace(/[시구]$/, ''));
    expect(PLAN_PROJECTS.filter((p) => p.name === '수도권 광역급행철도').every((p) => !p.areas.length)).toBe(true);
    expect(plansIn(PLAN_PROJECTS, '경기도 고양시 일산동구').map((p) => p.id)).toEqual(['plan5:goyang-eunpyeong-ilsan']); expect(plansIn(PLAN_PROJECTS, '경기도 양주시').map((p) => p.id)).toEqual(['plan5:r-line3-yangju']); expect(plansIn(PLAN_PROJECTS, '서울특별시 강남구')).toEqual([]);
  });
  it('위치·날짜·점수 칸을 만들지 않는다', () => { for (const p of PLAN_PROJECTS) expect(Object.keys(p).filter((k) => !['id', 'stage', 'kind', 'name', 'route', 'page', 'note', 'areas', 'unlike'].includes(k))).toEqual([]); });
});

describe('겹치는 사업', () => {
  it('기존 12개와 겹치지 않고, 급행철도 세 줄은 구간이 달라 모두 남는다', () => { expect(raw.length).toBe(12); const d = distinctPlans(PLAN_PROJECTS, raw); expect(d.length).toBe(44); expect(new Set([...d.map((p) => p.id), ...raw.map((x) => x.id)]).size).toBe(56); });
  it('같은 줄이 두 번 오거나 기존 목록에 같은 이름이 생기면 한 번만', () => {
    const [a] = PLAN_PROJECTS; expect(distinctPlans([a, { ...a, id: 'plan5:copy', route: '서울 ～ 화성' }], [])).toEqual([a]); expect(distinctPlans([a, a], [])).toEqual([a]); const hub = PLAN_PROJECTS.find((p) => p.id === 'plan5:hub-guil')!; expect(distinctPlans([hub], [{ id: 'x', name: '구일역환승센터' }])).toEqual([]);
  });
  it('비슷한 이름의 다른 사업은 따로 두고 서로 가리킨다', () => { for (const p of PLAN_PROJECTS) if (p.unlike) expect(DEVELOPMENT_FACTS.some((f) => f.id === p.unlike)).toBe(true); expect(PLAN_PROJECTS.find((p) => p.unlike === 'sinansan-line')).toMatchObject({ stage: 'review', name: '신안산선 대부도 연장' }); });
  it('공사 중은 출처로 확인된 다섯 사업뿐이다', () => { const on = DEVELOPMENT_FACTS.filter((f) => f.stage === 'underway'); expect(on.map((f) => f.id)).toEqual(['gtx-a', 'gtx-c', 'yongsan-ibd', 'sinansan-line', 'daejeon-line2']); expect(on.every((f) => f.level === 'confirmed' && f.sources.length)).toBe(true); expect(DEV_STAGES.map(([k]) => k)).toEqual(['underway', 'adopted', 'review', 'other']); });
});

it('검색에서 계획 사업을 찾고 단계를 함께 보인다', () => {
  const e = new UnifiedSearchEngine({ regions: [], complexes: [], sudogwonApts: [], projects: raw, plans: PLAN_PROJECTS, cheongyak: [] } as never), r = e.search('대부도', 'all'); expect(r.items.map((i) => [i.title, i.meta])).toEqual([['신안산선 대부도 연장', '추가검토']]); expect(e.search('왕숙2', 'all').items[0].title).toBe('수도권 광역급행철도 (교산~왕숙2)');
});
