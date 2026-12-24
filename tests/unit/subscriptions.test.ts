import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 형식 선언이 없는 생성 도구
import { build, checkRatio, number, parseCsv } from '../../scripts/build-subscriptions.mjs';
import { maxPriceText, resultText, SubscriptionBook, type SubscriptionData } from '../../src/subscriptions';

const data = JSON.parse(readFileSync(new URL('../../public/data/subscriptions.json', import.meta.url), 'utf8')) as SubscriptionData;
const book = new SubscriptionBook(data);
const rem = { houseManageNo: '2026910218', pblancNo: '2026910218', category: 'remainder' as const, state: '01', type: '084.5396A' };

describe('공식 청약 자료', () => {
  it('시티오씨엘 8단지는 2025-11-28 기준으로 발표 전이라 결과가 없다', () => {
    const n = book.notices.find((x) => x.houseManageNo === '2025000560')!;
    expect(n).toMatchObject({ name: '시티오씨엘 8단지', units: 1349, start: '2025-12-01', end: '2025-12-03', winners: '2025-12-09' });
    expect(n.types).toHaveLength(8);
    expect(n.types[2]).toEqual({ type: '084.9771A', area: 114.883, general: 258, special: 311, maxPriceMan: 67080 });
    const r = book.result({ houseManageNo: n.houseManageNo, pblancNo: n.pblancNo, category: 'general', state: '', type: '084.9771A' });
    expect(r).toEqual({ status: 'unreported', why: 'before-result', asOf: '2025-11-28' });
    expect(resultText(r)).not.toMatch(/접수 0|0 대 1/);
  });
  it('2026910218 의 084.5396A 는 공급 2, 접수 0, 미달 2로 발표됐다', () => {
    const r = book.result(rem);
    expect(r).toMatchObject({ status: 'published', supply: 2, applied: 0, deficit: 2, source: { id: '15128190', date: '2026-08-18' } });
    expect(resultText(r)).toBe('공급 2 · 접수 0 · 2세대 미달');
  });
  it('열쇠가 하나라도 다르면 결과를 주지 않는다', () => {
    for (const over of [{ houseManageNo: '2026910219' }, { pblancNo: '2026910219' }, { category: 'general' as const }, { state: '02' }, { type: '084.5396B' }, { type: '084.5396' }])
      expect(book.result({ ...rem, ...over }).status).toBe('unreported');
  });
  it('최고금액은 만원 단위로 읽고, 자료마다 기준일과 이용조건이 있다', () => {
    expect([67080, 133750, 60000, 9500, null].map(maxPriceText)).toEqual(['6억 7,080만원', '13억 3,750만원', '6억원', '9,500만원', '미상']);
    expect(Object.values(data.sources).map((s) => [s.id, s.date])).toEqual([['15101046', '2025-11-28'], ['15101047', '2025-11-28'], ['15128190', '2026-08-18']]);
    for (const s of Object.values(data.sources)) expect(s.license).toContain('제한 없음');
  });
});

describe('청약 자료 만들기', () => {
  const N = (over = {}) => ({ 주택관리번호: '2025000001', 공고번호: '2025000001', 주택명: 'ㄱ', 주택구분코드명: 'APT', 주택상세구분코드명: '민영', 분양구분코드명: '분양주택', 공급지역명: '서울', 공급위치: '', 공급규모: '', 모집공고일: '2025-01-01', 청약접수시작일: '', 청약접수종료일: '', 당첨자발표일: '', 입주예정월: '', ...over });
  const T = (over = {}) => ({ 주택관리번호: '2025000001', 공고번호: '2025000001', 주택형: '084.0000A', 주택공급면적: '', 일반공급세대수: '0', 특별공급세대수: '', 공급금액_분양최고금액: '', ...over });
  const R = (over = {}) => ({ 주택관리번호: '2025910001', 공고번호: '2025910001', 사전_사후구분: '01', 주택형: '084.0000A', 공급세대수: '2', 접수건수: '', 경쟁률: '', ...over });
  const run = (notices: object[], types: object[], remainders: object[]) => build({ notices, types, remainders }, { notices: 'a', types: 'b', remainders: 'c' }, 2024) as SubscriptionData;

  it('빈칸은 null, 적힌 0 은 0 으로 남긴다', () => {
    expect([number(''), number('0'), number('12')]).toEqual([null, 0, 12]);
    const out = run([N()], [T()], [R(), R({ 주택형: '084.0000B', 접수건수: '0', 경쟁률: '(△2)' })]);
    expect(out.notices[0][8]).toBeNull();
    expect(out.notices[0][14][0]).toEqual(['084.0000A', null, 0, null, null]);
    const types = new SubscriptionBook(out).remainders[0].types.map((t) => t.result);
    expect(types[0]).toMatchObject({ status: 'unreported', why: 'not-in-file' });
    expect(types[1]).toMatchObject({ status: 'published', applied: 0, deficit: 2 });
  });
  it('이상한 원본이면 만들지 않고 멈춘다', () => {
    expect(() => run([N(), N()], [], [])).toThrow(/두 번/);
    expect(() => run([N()], [T(), T()], [])).toThrow(/두 번/);
    expect(() => run([], [T()], [])).toThrow(/공고가 없는/);
    expect(() => run([N({ 주택관리번호: '12' })], [], [])).toThrow(/번호 형식/);
    expect(() => number('-1')).toThrow();
    expect(() => checkRatio(2, 0, '(△1)')).toThrow();
    expect(() => checkRatio(2, 10, '4')).toThrow();
    expect(() => checkRatio(2, 0, '-')).toThrow();
    expect(() => checkRatio(0, 3, '-')).not.toThrow();
    expect(() => parseCsv('a,b\n1\n')).toThrow(/칸 수/);
    expect(parseCsv('a,b\n"1,2","3""4"\n')).toEqual([{ a: '1,2', b: '3"4' }]);
  });
});
