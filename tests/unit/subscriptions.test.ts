import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 형식 선언이 없는 생성 도구
import { build, checkRatio, number, parseCsv } from '../../scripts/build-subscriptions.mjs';
import { maxPriceText, resultText, SubscriptionBook, type SubscriptionData } from '../../src/subscriptions';

const data = JSON.parse(readFileSync(new URL('../../public/data/subscriptions.json', import.meta.url), 'utf8')) as SubscriptionData;
const book = new SubscriptionBook(data);
const rem = { houseManageNo: '2026910218', pblancNo: '2026910218', category: 'remainder' as const, state: '01', type: '084.5396A' };

describe('공식 청약 자료', () => {
  it('시티오씨엘 8단지는 공고는 2025-11-28, 결과는 2026-10-22 자료에서 정확한 열쇠로 이어진다', () => {
    const n = book.notices.find((x) => x.houseManageNo === '2025000560')!;
    expect(n).toMatchObject({ name: '시티오씨엘 8단지', units: 1349, start: '2025-12-01', end: '2025-12-03', winners: '2025-12-09' });
    expect(n.types).toHaveLength(8);
    expect(n.types[2]).toEqual({ type: '084.9771A', area: 114.883, general: 258, special: 311, maxPriceMan: 67080 });
    const r = book.result({ houseManageNo: n.houseManageNo, pblancNo: n.pblancNo, category: 'general', state: '', type: '084.9771A' });
    // 공식 파일: 공급 507, 접수 200+40+43+18
    expect(r).toMatchObject({ status: 'published', supply: 507, applied: 301, ratio: null, deficit: 206, source: { id: '15101048', date: '2026-10-22' } });
    expect(resultText(r)).toBe('공급 507 · 접수 301 · 206세대 미달');
    const small = book.result({ houseManageNo: n.houseManageNo, pblancNo: n.pblancNo, category: 'general', state: '', type: '059.9801' });
    expect(small).toMatchObject({ supply: 73, applied: 534, ratio: '1순위 해당지역 6.22', deficit: null });
  });
  it('공고에 없는 결과는 번호로만 두고, 결과가 없는 공고는 0 이 아니라 자료 없음이다', () => {
    const g = book.generals.find((x) => x.houseManageNo === '2026000404')!;
    expect(g.hasNotice).toBe(false);
    const none = book.notices.flatMap((n) => n.types.map((t) => book.result({ ...n, category: 'general', state: '', type: t.type }))).filter((r) => r.status === 'unreported');
    expect(none.length).toBeGreaterThan(0);
    for (const r of none) expect(resultText(r)).not.toMatch(/접수 0|0 대 1/);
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
    expect(Object.values(data.sources).map((s) => [s.id, s.date])).toEqual([['15101046', '2025-11-28'], ['15101047', '2025-11-28'], ['15101048', '2026-10-22'], ['15128190', '2026-08-18']]);
    for (const s of Object.values(data.sources)) expect(s.license).toContain('제한 없음');
  });
});

describe('청약 자료 만들기', () => {
  const N = (over = {}) => ({ 주택관리번호: '2025000001', 공고번호: '2025000001', 주택명: 'ㄱ', 주택구분코드명: 'APT', 주택상세구분코드명: '민영', 분양구분코드명: '분양주택', 공급지역명: '서울', 공급위치: '', 공급규모: '', 모집공고일: '2025-01-01', 청약접수시작일: '', 청약접수종료일: '', 당첨자발표일: '', 입주예정월: '', ...over });
  const T = (over = {}) => ({ 주택관리번호: '2025000001', 공고번호: '2025000001', 주택형: '084.0000A', 주택공급면적: '', 일반공급세대수: '0', 특별공급세대수: '', 공급금액_분양최고금액: '', ...over });
  const R = (over = {}) => ({ 주택관리번호: '2025910001', 공고번호: '2025910001', 사전_사후구분: '01', 주택형: '084.0000A', 공급세대수: '2', 접수건수: '', 경쟁률: '', ...over });
  const G = (순위: string, 거주코드: string, 접수건수: string, 경쟁률 = '', over = {}) => ({ 주택관리번호: '2025000001', 공고번호: '2025000001', 주택형: '084.0000A', 공급세대수: '5', 순위, 거주코드, 접수건수, 경쟁률, ...over });
  const run = (notices: object[], types: object[], remainders: object[], results: object[] = []) => build({ notices, types, results, remainders }, { notices: 'a', types: 'b', results: 'd', remainders: 'c' }, 2024) as SubscriptionData;

  it('일반공급은 순위 줄이 다 있고 미달 수가 맞을 때만 만든다', () => {
    const full = [G('2', '02', '0', '(△3)'), G('1', '01', '2', '(△3)'), G('1', '02', '0', '(△3)'), G('2', '01', '0', '(△3)')];
    expect(run([N()], [T()], [], full).results).toEqual([['2025000001', '2025000001', [['084.0000A', 5, [['1-01', 2, '(△3)'], ['1-02', 0, '(△3)'], ['2-01', 0, '(△3)'], ['2-02', 0, '(△3)']]]]]]);
    const r = (rows: object[]) => new SubscriptionBook(run([N()], [T()], [], rows)).generals[0].types[0].result;
    expect(r(full)).toMatchObject({ applied: 2, deficit: 3, ratio: null });
    // 한 줄이라도 접수가 비면 합계를 만들지 않는다
    expect(r([G('1', '01', '9', '1.80'), G('1', '02', ''), G('2', '01', '0'), G('2', '02', '0')])).toMatchObject({ status: 'unreported' });
    expect(() => run([N()], [T()], [], full.slice(1))).toThrow(/순위 줄/);
    expect(() => run([N()], [T()], [], [...full, full[0]])).toThrow(/두 번/);
    expect(() => run([N()], [T()], [], full.map((x) => ({ ...x, 경쟁률: '(△1)' })))).toThrow(/미달 수/);
    expect(() => run([N()], [T()], [], [{ ...full[0], 거주코드: '09' }])).toThrow(/모르는/);
  });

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
