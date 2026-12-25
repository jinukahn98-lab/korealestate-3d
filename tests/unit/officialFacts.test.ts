import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 형식 선언이 없는 스크립트
import { eligibleIds, factOf } from '../../scripts/facts-rules.mjs';
import { AddressBook, type AddressBookData } from '../../src/addressBook';
import { matchFlagship } from '../../src/areaPrices';
import { FLAGSHIP_COMPLEXES } from '../../src/complexes';
import { complexFacts, officialRecord, type OfficialFactsData } from '../../src/officialFacts';
import type { RealAptComplex } from '../../src/types';

const json = (f: string) => JSON.parse(readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'));
const raw: AddressBookData = json('public/data/apt-addresses.json'), data: OfficialFactsData = json('public/data/apt-facts.json'), report = json('data/facts-report.json');
const apts: { cols: string[]; rows: (string | number)[][]; sharedAddress: string[]; identity: Record<string, unknown> } = json('public/data/sudogwon-apts.json');
const book = new AddressBook(raw), C = Object.fromEntries(apts.cols.map((c, i) => [c, i]));
const all = apts.rows.map((r) => ({ name: String(r[C.name]), region: String(r[C.region]), dong: String(r[C.dong]), year: Number(r[C.buildYear]) }));
const of = (name: string, dong: string, region: string) => officialRecord(all.find((t) => t.name === name && t.dong === dong && t.region.endsWith(region))!, book, data);
const apt = (over: Partial<RealAptComplex> = {}) => ({ buildYear: 1979, fresh: true, mixedCount: 0, ...over }) as RealAptComplex;

describe('실제 자료', () => {
  it('은마·래미안안양메가트리아·광교중흥에스클래스의 공식 값', () => {
    expect(of('은마', '대치동', '강남구')).toMatchObject({ ok: true, id: '11680100001381', buildings: 28, households: 4424, approved: '1979-08-30', apart: null, source: { date: '2026-08-31' } });
    expect(of('래미안안양메가트리아', '안양동', '만안구')).toMatchObject({ buildings: 35, households: 4250, approved: '2016-10-26' });
    expect(of('광교중흥에스클래스', '원천동', '영통구')).toMatchObject({ buildings: 10, households: 2231, approved: '2019-05-30' });
  });
  it('13,474줄이 13,008 + 공유 293 + 미확정 137 + 번호 불명 36 으로 나뉜다', () => {
    const n: Record<string, number> = {}, by: Record<string, number> = {}, ids = new Set<string>();
    for (const t of all) {
      const r = officialRecord(t, book, data), k = r.ok ? 'ok' : r.kind; n[k] = (n[k] ?? 0) + 1;
      if (!r.ok) continue;
      by[t.region.slice(0, 2)] = (by[t.region.slice(0, 2)] ?? 0) + 1; ids.add(r.id);
      if (!(r.buildings > 0 && r.households >= r.buildings && Number(r.approved.slice(0, 4)) === t.year)) throw new Error(t.name);
    }
    expect(all.length).toBe(13474); expect(n).toEqual({ ok: 13008, shared: 293, unresolved: 137, 'no-id': 36 }); expect(by).toEqual({ 서울: 6950, 경기: 4806, 인천: 1252 });
    expect(ids.size).toBe(13008); expect(Object.values(data.facts).reduce((a, x) => a + Object.keys(x).length, 0)).toBe(13008); expect(data.count).toBe(13008);
    expect(report.counts).toMatchObject({ total: 13474, matched: 13008, shared: 293, unresolved: 137, noIdentity: 36, by }); expect(report.withheld.length).toBe(36);
  });
  it('공유 주소·미확정은 단지 자료의 목록과 같고 값이 하나도 없다', () => {
    for (const t of all) {
      const k = `${t.region}|${t.dong}|${t.name}`, r = officialRecord(t, book, data);
      if (apts.sharedAddress.includes(k) && (r.ok || r.kind !== 'shared')) throw new Error(k);
      if (k in apts.identity && (r.ok || r.kind !== 'unresolved')) throw new Error(k);
    }
  });
  it('합친 이름·겹친 번호·번호 없음은 비우고, 임대를 따로 등록한 곳은 그렇다고 적는다', () => {
    expect(of('마포그랑자이', '대흥동', '마포구')).toMatchObject({ ok: false, kind: 'no-id', why: '공식 단지 4개를 합친 거래 이름' });
    const two = of('마포그랑자이(2단지)', '대흥동', '마포구'); expect(two).toMatchObject({ households: 132, apart: { ids: 1, households: 66 } });
    expect(complexFacts(null, two).find((f) => f.key === 'households')!.detail).toBe('같은 지번·승인일로 따로 등록된 번호 1개(66세대)는 넣지 않음');
    for (const n of ['무지개(12단지)(주공)', '무지개(12단지)(주공뜨란체)']) expect(of(n, '구미동', '분당구')).toMatchObject({ ok: false, why: '같은 단지고유번호를 쓰는 거래 이름이 둘 이상' });
    expect(of('잠실르엘', '신천동', '송파구')).toMatchObject({ ok: false, kind: 'no-id' }); expect(of('공덕SK리더스뷰', '공덕동', '마포구')).toMatchObject({ ok: false, kind: 'unresolved' });
  });
  it('대표 단지는 이어진 거래 줄과 같은 번호이거나 비어 있다', () => {
    const rows = all.map((t) => ({ ...t, buildYear: t.year })) as unknown as RealAptComplex[]; let both = 0;
    for (const c of FLAGSHIP_COMPLEXES) {
      expect(c).not.toHaveProperty('households'); expect(c).not.toHaveProperty('maxFloors'); expect(c).not.toHaveProperty('summary');
      const m = matchFlagship(c, rows), a = officialRecord({ ...c, year: c.builtYear }, book, data), b = m && officialRecord({ ...m, year: m.buildYear }, book, data);
      if (a.ok && b?.ok) { expect([c.name, a.id]).toEqual([c.name, b.id]); both++; }
    }
    expect(both).toBeGreaterThan(5);
  });
});

describe('규칙', () => {
  const src = { name: '부동산원', date: '2026-08-31' };
  const mini = (entry: unknown, extra: Partial<AddressBookData> = {}) => new AddressBook({ sources: [src], pointSource: 0, approvedThrough: '2025-12-31', rules: ['이름 같음'], regions: { 구: { 동: { 가: entry } } }, ...extra } as AddressBookData);
  const facts: OfficialFactsData = { source: { ...src, url: 'https://x' }, count: 1, facts: { '11680': { '100000001': [3, 200, 20010405] } } }, t = { region: '구', dong: '동', name: '가', year: 2001 };
  const e = (ids: unknown, shared = 0) => ['1', '길 1', 0, 0, 0, 0, 0, 0, shared, ids, 1];
  it('승인 연도가 다르거나 공유 주소면 번호가 있어도 주지 않는다', () => {
    expect(officialRecord(t, mini(e(11680100000001)), facts)).toMatchObject({ ok: true, approved: '2001-04-05' });
    expect(officialRecord({ ...t, year: 2002 }, mini(e(11680100000001)), facts)).toMatchObject({ ok: false, kind: 'no-id' });
    expect(officialRecord(t, mini(e(11680100000001, 1), { shared: [{ names: ['가', '나'], campus: '가나', by: 'list', source: 0 }] }), facts)).toMatchObject({ ok: false, kind: 'shared' });
    expect(officialRecord(t, mini(-2), facts)).toMatchObject({ ok: false, kind: 'unresolved' }); expect(officialRecord({ ...t, name: '없음' }, mini(1), facts)).toMatchObject({ ok: false, kind: 'unresolved' });
  });
  it('층수는 늘 비어 있고, 오래된 거래 집계여도 공식 값은 그대로다', () => {
    const r = officialRecord(t, mini(e(11680100000001)), facts), by = (a: RealAptComplex | null, x = r) => Object.fromEntries(complexFacts(a, x).map((f) => [f.key, f]));
    const old = by(apt({ buildYear: 2001, fresh: false })); expect(old).toMatchObject({ buildings: { value: '3개 동' }, households: { value: '200세대' }, approved: { value: '2001-04-05' }, floors: { state: 'unknown', value: '확인된 자료 없음' } });
    expect(old.built.detail).toContain('과거 집계'); expect(by(apt({ mixedCount: 2 })).built.state).toBe('unknown');
    const none = by(null, { ok: false, kind: 'shared', why: '이유' }); for (const f of Object.values(none)) { expect(f.state).toBe('unknown'); expect(f.value).not.toMatch(/\d/); }
  });
  it('만들 때: 겹친 번호는 모두 빼고, 이상한 값이면 멈춘다', () => {
    const row = (name: string, entry: unknown) => ({ region: '구', dong: '동', name, year: 2001, entry });
    const r = eligibleIds([row('가', e(1)), row('나', e(2)), row('다', e(2)), row('라', e([1, 3])), row('마', e(0)), row('바', e(4, 1)), row('사', 2)]);
    expect([...r.ids.keys()]).toEqual(['1']); expect(r.counts).toEqual({ total: 7, matched: 1, shared: 1, unresolved: 1, noIdentity: 4 });
    const ok = { 단지고유번호: '1', 단지종류: '1', 동수: '3', 세대수: '200', 사용승인일: '2001-04-05' };
    expect(factOf(ok, 2001)).toEqual([3, 200, 20010405]); expect(factOf(ok, 2001, [{ ...ok, 세대수: '20' }])).toEqual([3, 200, 20010405, 1, 20]);
    for (const bad of [{ 동수: '0' }, { 세대수: '' }, { 사용승인일: '2001-02-30' }, { 사용승인일: '2000-04-05' }, { 단지종류: '3' }]) expect(() => factOf({ ...ok, ...bad }, 2001)).toThrow();
  });
});
