import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 생성 스크립트는 형 선언이 없다
import { decide } from '../../scripts/address-rules.mjs';
// @ts-expect-error 생성 스크립트는 형 선언이 없다
import { locationMetrics } from '../../scripts/location-metrics.mjs';
import { AddressBook, type AddressBookData } from '../../src/addressBook';
import { checkedMetrics } from '../../src/data';
import type { LocationMetrics } from '../../src/types';

const text = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const book = JSON.parse(text('public/data/apt-addresses.json')) as AddressBookData & { counts: LocationMetrics };
const apts = JSON.parse(text('public/data/sudogwon-apts.json')) as { rows: (string | number)[][]; identity: Record<string, number>; sharedAddress: string[]; locations: LocationMetrics };
const csv = (s: string) => [...s.matchAll(/("(?:[^"]|"")*"|[^,\n]*)(,|\n)/g)].reduce<string[][]>((rows, [, v, end]) => { rows[rows.length - 1].push(v.startsWith('"') ? v.slice(1, -1).replace(/""/g, '"') : v); if (end === '\n') rows.push([]); return rows; }, [[]]).slice(0, -1);
const [head, ...body] = csv(text('data/address-provenance.csv'));
const table = body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));

describe('위치 근거 집계', () => {
  it('배포하는 수는 실제 자료를 다시 센 값과 같고, 주소 확인과 좌표 확인을 나눠 센다', () => {
    // 생성 코드와 따로, 줄마다 직접 센다
    const n = { address: 0, shared: 0, campus: 0, campusPoint: 0, officialPoint: 0, unresolved: 0 };
    for (const [name, region, dong] of apts.rows as string[][]) {
      const e = book.regions[region]?.[dong]?.[name];
      if (!Array.isArray(e)) { n.unresolved++; continue; }
      n.address++;
      const point = Boolean(e[3] && e[4]);
      if (!e[8]) { if (point) n.officialPoint++; continue; }
      n.shared++;
      if (book.shared![e[8] - 1].campus) { n.campus++; if (point) n.campusPoint++; } else expect(point).toBe(false);
    }
    expect(apts.locations).toMatchObject({ total: apts.rows.length, ...n, individual: n.address - n.shared, lookup: n.address - n.shared - n.officialPoint, indistinct: n.shared - n.campus });
    expect(book.counts).toMatchObject(locationMetrics(apts.rows, book));
    expect(n).toEqual({ address: 13337, shared: 293, campus: 228, campusPoint: 53, officialPoint: 2223, unresolved: 137 });
  });
  it('집계가 단지 줄과 맞지 않으면 화면에 쓰지 않는다', () => {
    const args = [apts.rows.length, Object.keys(apts.identity).length, apts.sharedAddress.length] as const;
    expect(checkedMetrics(apts.locations, ...args)).toBe(apts.locations);
    expect(checkedMetrics({ ...apts.locations, officialPoint: 2276 }, ...args)).toBeUndefined();
    expect(checkedMetrics(apts.locations, args[0], args[1], args[2] + 1)).toBeUndefined();
    expect(checkedMetrics(undefined, ...args)).toBeUndefined();
  });
});

describe('단지별 식별 근거', () => {
  it('앱 단지마다 한 줄이고, 번호·방법·승인연도·출처·기준일이 있거나 미확인이다', () => {
    expect(table.map((r) => `${r['시군구']}|${r['동']}|${r['앱 단지명']}`)).toEqual(apts.rows.map((r) => `${r[1]}|${r[2]}|${r[0]}`));
    const b = new AddressBook(book);
    for (const r of table) {
      const found = b.lookup({ region: r['시군구'], dong: r['동'], name: r['앱 단지명'] });
      if (found.status !== 'confirmed') { expect([r['단지고유번호'], r['이은 방법'], r['지번'], r['주소 출처']]).toEqual(['미확인', '미확인', '미확인', '미확인']); continue; }
      // 성남시 목록에는 승인일이 없다
      if (r['승인일(또는 연도)'] === '미확인') expect(r['이은 방법']).toBe('시청 목록의 이름'); else expect(r['승인일(또는 연도)'].slice(0, 4)).toBe(r['앱 건축년도']);
      expect(r['출처 기준일']).toMatch(/^20\d\d-\d\d-\d\d$/);
      expect(found.address.proof.ids.join('+') || '미확인').toBe(r['단지고유번호']);
      expect(found.address.proof.rule).toBe(r['이은 방법']);
      if (r['단지고유번호'] !== '미확인') { expect(r['단지고유번호']).toMatch(/^\d{14}(\+\d{14})*$/); expect(r['주소 출처']).toBe('한국부동산원 공동주택 단지 식별정보'); }
      if (found.address.point) expect(r['좌표의 서울시 단지코드']).toMatch(/^A\d{8}/);
    }
    // 시청·지자체 목록이나 거래 지번으로만 이은 곳은 번호를 지어내지 않는다
    expect(table.filter((r) => r['단지고유번호'] === '미확인' && r['이은 방법'] !== '미확인')).toHaveLength(34);
  });
  it.each([
    ['서울특별시 강남구', '개포동', '개포주공6단지', '11680100001455', '1983-10-26', '185', 'A13599303', [127.0726818, 37.489122]],
    ['서울특별시 강남구', '개포동', '개포주공7단지', '11680100256608', '1983-10-26', '185', 'A13599301', [127.0724108, 37.489486]],
    ['서울특별시 강남구', '자곡동', '강남브리즈힐(토지임대부아파트)', '11680120304409', '2014-10-30', '618', 'A13520004', [127.0911124, 37.4726409]],
    ['서울특별시 서초구', '우면동', '호반써밋서초파크뷰(토지임대부아파트)', '11650120278553', '2013-12-04', '789', 'A13778210', [127.0255344, 37.4590171]],
  ])('%s %s %s: 식별번호·승인일·서울시 좌표가 맞고 추정 좌표가 아니다', (region, dong, name, id, approved, lot, code, [lng, lat]) => {
    const r = table.find((x) => x['앱 단지명'] === name && x['동'] === dong)!;
    expect([r['단지고유번호'], r['승인일(또는 연도)'], r['지번'], r['좌표의 서울시 단지코드'], r['위치 근거']]).toEqual([id, approved, lot, code, '개별 공식 좌표']);
    const f = new AddressBook(book).lookup({ region, dong, name });
    expect(f).toMatchObject({ status: 'confirmed', address: { lot, point: { lng, lat, source: { name: '서울시 공동주택 아파트 정보' } }, proof: { ids: [id] } } });
    expect(f).not.toHaveProperty('address.shared');
    const guess = apts.rows.find((x) => x[0] === name && x[2] === dong)!;
    expect([guess[3], guess[4]]).not.toEqual([lng, lat]);
  });
  it('이름·연도·지번이 같아도 도로명이 다른 두 단지면 고르지 않는다', () => {
    const row = (id: string, road: string) => ({ id, lot: '479', road, names: ['공덕SK리더스뷰', '', ''], year: 2021, households: 1, buildings: 1 });
    expect(decide({ name: '공덕SK리더스뷰', year: 2021 }, { pool: [row('1', '백범로31길 7'), row('2', '백범로31길 8')] }, 2025)).toEqual({ why: 'same-name', count: 2 });
    expect(decide({ name: '공덕SK리더스뷰', year: 2021 }, { pool: [row('1', '백범로31길 7'), row('2', '백범로31길 7')] }, 2025)).toMatchObject({ rule: 'exact', idUnclear: true });
    expect(new AddressBook(book).lookup({ region: '서울특별시 마포구', dong: '공덕동', name: '공덕SK리더스뷰' })).toEqual({ status: 'same-name', count: 2 });
  });
});
