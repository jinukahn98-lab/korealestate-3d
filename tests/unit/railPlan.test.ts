import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEVELOPMENT_FACTS } from '../../src/developmentFacts';
import { groupDevelopments } from '../../src/developments';
import { sourceOf } from '../../src/engine/sources';
import { PLAN_PROJECTS, PROGRAMS, DEV_STAGES, areaLabel, distinctPlans, planTitle, plansIn } from '../../src/planProjects';
import { RAIL_PLAN, RAIL_SITES, RAIL_STAGES, railTitle } from '../../src/railPlan';
import { UnifiedSearchEngine } from '../../src/searchEngine';

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8'), source = read('../fixtures/rail1-p1-2-5-7.txt'), squash = (s: string) => s.replace(/\s/g, '');
const raw = groupDevelopments(JSON.parse(read('../../public/data/snapshot.json')).development);
/** 우리 자료를 보지 않고 원문 표를 읽는다 */
const rows = source.slice(source.indexOf('참고2')).split(/(?=< )/).slice(1).map((b) => {
  const [, where, line, name] = b.match(/^< (.+?)\/ (.+?) \/ (.+?) >/)!, one = (re: RegExp) => b.match(re)!;
  const [, section, spots] = one(/\(구간\) (.+?)\((\d+)개소\)/), [, km, method] = one(/\(연장\/방식\) ([\d.]+)km\/ (지하화|데크화)/);
  return { where, line, name, section, spots: +spots, km: +km, method, area: +one(/\(개발면적\) ([\d.]+)만㎡/)[1], cost: +one(/\(총사업비\) ([\d.]+)조원\(추정\)/)[1], conditional: /\* 조건부 선정/.test(b), note: squash(b.split('(주요특징)')[1] ?? '').replace(/,?-5-.*|□.*/s, '').replace(/^,|(?<=\)),(?=하부)/g, '') };
});
const page = (name: string) => { const i = source.indexOf(`/ ${name} >`, source.indexOf('참고2')); return Number(source.slice(i).match(/- (\d) -/)![1]); };

describe('제1차 철도지하화통합개발 종합계획', () => {
  it('12곳의 지역·노선·구간·방식·연장·면적·사업비가 원문 표와 하나도 다르지 않다', () => {
    expect(rows.length).toBe(12); expect(RAIL_SITES.map((s) => ({ where: s.where, line: s.line, name: s.name, section: s.section, spots: s.spots, km: s.km, method: s.method, area: s.area, cost: s.cost, conditional: s.stage === 'conditional', note: squash(s.note ?? '') }))).toEqual(rows);
    for (const s of RAIL_SITES) expect(page(s.name), s.id).toBe(s.page);
  });
  it('선도 3, 신규 9(조건부 2), 지하화 8, 데크화 4', () => {
    const n = (k: string) => RAIL_SITES.filter((s) => s.stage === k || s.method === k).length; expect(['basic', 'prestudy', 'conditional', '지하화', '데크화'].map(n)).toEqual([3, 7, 2, 8, 4]);
    const lead = source.slice(source.indexOf('□ 선도사업 (3개)'), source.indexOf('□ 신규 사업 (9개)')); for (const s of RAIL_SITES) expect(lead.includes(`/ ${s.name} >`), s.id).toBe(s.stage === 'basic');
    expect(RAIL_SITES.filter((s) => s.stage === 'conditional').map((s) => s.name)).toEqual(['석수역~명학역', '운정역']); expect(new Set(RAIL_SITES.map((s) => s.id)).size).toBe(12);
  });
  it('원문의 합계는 따로 적고, 줄을 더한 값과도 맞는다', () => {
    expect(squash(source)).toContain('총연장은122.4km,개발구역면적은792만㎡'); expect(source).toContain('총사업비 53.6조원'); const { km, area, cost } = RAIL_PLAN.stated; expect([km, area, cost]).toEqual([122.4, 792, 53.6]);
    const sum = (k: 'km' | 'area' | 'cost') => RAIL_SITES.reduce((a, s) => a + Math.round(s[k] * 10), 0) / 10; expect([sum('km'), sum('area'), sum('cost')]).toEqual([122.4, 792, 53.6]);
  });
  it('단계 설명은 원문 2쪽의 절차를 넘지 않고, 고시는 예고로만 적는다', () => {
    const p2 = squash(source); for (const x of ['현재기본계획수립중으로‘27년에공공기관예비타당성조사에착수할계획', '계획보완과사전타당성조사를거쳐기본계획을수립할예정', '고시후2년안에재무성개선등사업계획조정후사전타당성조사착수계획', '12월23일｢제1차철도지하화통합개발종합계획｣을고시한다']) expect(p2, x).toContain(x);
    expect(RAIL_STAGES.basic.next).toContain('2027년 공공기관 예비타당성조사'); expect(RAIL_STAGES.conditional.next).toMatch(/2년 안에 재무성 개선.*조정한 뒤 사전타당성조사/); expect(JSON.stringify([RAIL_STAGES, RAIL_PLAN])).not.toMatch(/공사 중|착공 예정|2026-797|개통/);
  });
  it('좌표·점수·영향 칸을 만들지 않고, 시 이름까지만 붙인다', () => {
    for (const s of RAIL_SITES) { expect(Object.keys(s).sort()).toEqual(['areas', 'area', 'cost', 'id', 'km', 'line', 'method', 'name', 'note', 'page', 'section', 'spots', 'stage', 'where', 'zone'].sort()); for (const a of s.areas) expect(s.where, a).toContain(areaLabel(a).replace(/시$/, '')); }
    const ids = (d: string) => plansIn(RAIL_SITES, d).map((s) => s.id); expect(ids('경기도 안산시 단원구')).toEqual(['rail1:ansan']); expect(ids('경기도 평택시')).toEqual(['rail1:seojeongni']); for (const d of ['서울특별시 용산구', '서울특별시 도봉구', '인천광역시 부평구', '부산광역시 남구', '대전광역시 중구', '광주광역시 북구']) expect(ids(d), d).toEqual([]);
  });
});

describe('다른 계획과 섞이지 않음', () => {
  it('광역교통계획 68·24와 기존 12는 그대로이고, 이름과 id 가 겹치지 않는다', () => {
    const plans = distinctPlans(PLAN_PROJECTS, raw); expect([plans.filter((p) => p.stage === 'adopted').length, plans.filter((p) => p.stage === 'review').length, raw.length]).toEqual([68, 24, 12]);
    const names = new Set([...plans.map(planTitle), ...raw.map((d) => d.name)].map(squash)); for (const s of RAIL_SITES) expect(names.has(squash(railTitle(s))), s.id).toBe(false); expect(new Set([...plans.map((p) => p.id), ...raw.map((d) => d.id), ...RAIL_SITES.map((s) => s.id)]).size).toBe(116);
    expect(PROGRAMS.map(([k]) => k)).toEqual(['metro', 'rail', 'legacy']); expect(DEV_STAGES.map(([k]) => k)).toEqual(['underway', 'adopted', 'review', 'basic', 'prestudy', 'conditional', 'other']);
  });
  it('출처 목록에 따로 있고 분석에는 쓰지 않는다', () => expect(sourceOf('molit:rail1')).toMatchObject({ use: 'app', rights: 'unverified', url: RAIL_PLAN.url, asof: RAIL_PLAN.announcedOn }));
  it('검색에서 광역교통계획의 대전역 환승센터와 나뉘어 나온다', () => {
    const e = new UnifiedSearchEngine({ regions: [], complexes: [], sudogwonApts: [], projects: raw, plans: PLAN_PROJECTS, rails: RAIL_SITES, cheongyak: [] } as never), t = e.search('대전역', 'all').items.map((i) => i.title); expect(t).toContain('대전역 데크화 (경부선)'); expect(t).toContain('대전역 환승센터'); expect(e.search('운정', 'all').items.map((i) => [i.title, i.meta])).toContainEqual(['운정역 지하화 (경의선)', '조건부 반영']);
  });
  it('GTX-C: 착수 뒤 공식 발표를 더하되 읽은 쪽을 밝히고, 동대문구 고시는 남긴다', () => { const c = DEVELOPMENT_FACTS.find((x) => x.id === 'gtx-c')!; expect(c.sources.find((s) => s.url.includes('number=71494'))).toMatchObject({ date: '2026-09-15', label: expect.stringContaining('별도 검토에서 확인') }); expect(c.sources.some((s) => s.url.includes('notAncmtMgtNo=22825'))).toBe(true); expect(c.status).toContain('구간마다 공사가 시작됐는지는 확인되지 않음'); });
});
