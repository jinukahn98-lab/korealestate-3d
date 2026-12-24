import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error 자료 갱신용 스크립트라 형 선언이 없다
import { MISCODED, canonicalProjects, distinct, nameKey, numbersClash, partialFrom, rebNumber, rebRegion, rebTable, refreshByParcel, refreshRow, relabel, scoreInput, seriesGap } from '../../scripts/data-rules.mjs';
import { DEVELOPMENT_FACTS } from '../../src/developmentFacts';

const root = new URL('../../', import.meta.url);
const read = (f: string) => JSON.parse(readFileSync(new URL(`public/data/${f}`, root), 'utf8'));
const snapshot = read('snapshot.json');

describe('지역 코드가 틀린 월간 시세', () => {
  it('실제 지역으로 옮기고, 옮긴 뒤 값이 없는 곳은 비운다', () => {
    const out = relabel({ '경기도 화성시': 'a', '경기도 광주시': 'b', '경기도 여주시': 'c', '서울특별시 중구': 'd' });
    expect(out).toEqual({ '경기도 파주시': 'a', '경기도 이천시': 'b', '경기도 광주시': 'c', '서울특별시 중구': 'd' });
    expect(() => relabel({ '경기도 화성시': 'a', '경기도 파주시': 'b' }, { '경기도 화성시': '경기도 파주시' })).toThrow('두 번');
  });
  it('저장본: 값이 없는 6곳이 0 이나 다른 지역 값으로 채워지지 않는다', () => {
    expect(snapshot.miscoded).toEqual(MISCODED);
    const missing = snapshot.regions.map((r: { region: string }) => r.region).filter((r: string) => !snapshot.monthly[r]).sort();
    expect(missing).toEqual(['경기도 양주시', '경기도 여주시', '경기도 용인시 처인구', '경기도 포천시', '경기도 화성시', '인천광역시 연수구']);
  });
  it('저장본: 옮긴 값의 건수가 공식 매매 건수와 맞는다', () => {
    const { months, regions } = snapshot.survey;
    for (const right of Object.values(MISCODED) as string[]) {
      const official = Object.fromEntries(months.map((m: string, i: number) => [m, regions[right].trades[i]]));
      expect(seriesGap(snapshot.monthly[right].history, official), right).toBeLessThan(0.5);
    }
  });
  it('겹치는 달이 적으면 맞는지 판단하지 않는다', () => {
    expect(seriesGap([{ year_month: '2026-01', trade_count: 5 }], { '2026-01': 5 })).toBeNull();
  });
});

describe('덜 모인 달', () => {
  it('신고 기한 30일이 지나지 않은 달부터 덜 모인 것으로 본다', () => {
    expect([partialFrom('2026-07-23'), partialFrom('2026-07-30'), partialFrom('2026-07-31'), partialFrom('2026-01-30')]).toEqual(['2026-06', '2026-07', '2026-07', '2026-01']);
  });
});

describe('부동산원 통계표', () => {
  const row = (...c: string[]) => ({ CATE1: c[0], CATE2: c[1], CATE3: c[2], CATE4: c[3] });
  it('지역 이름을 읽고 합계·폐지된 구는 뺀다', () => {
    expect(rebRegion(row('전남광주', '광주', '동구', '동구'))).toBe('광주광역시 동구');
    expect(rebRegion(row('세종', '세종', '세종', '세종'))).toBe('세종특별자치시 세종특별자치시');
    expect([rebRegion(row('경기', '경기', '경기', '경기')), rebRegion(row('인천', '(구)서구', '(구)서구', '(구)서구')), rebRegion(row('전국', '전국', '전국', '전국'))]).toEqual([null, null, null]);
  });
  it('빈칸·0·기호는 없음이고, 다른 항목의 칸은 섞지 않는다', () => {
    expect(['', '-', '0', null, '1,234.5'].map(rebNumber)).toEqual([null, null, null, null, 1234.5]);
    const t = rebTable([{ ...row('인천', '연수구', '연수구', '연수구'), COL_202611100001OD: '519', COL_202611100002OD: '40000', COL_202610100001OD: '-' }]);
    expect(t.get('인천광역시 연수구')).toEqual({ '2026-11': 519, '2026-10': null });
  });
  it('저장본: 억 단위이고, 공표되지 않는 지역은 없음이다', () => {
    const { regions, months, tradesMonth } = snapshot.survey;
    expect([months.at(-1), tradesMonth, months.length]).toEqual(['2026-11', '2026-10', 13]);
    for (const v of Object.values(regions) as { price: (number | null)[] }[]) for (const p of v.price) expect(p == null || (p > 0.5 && p < 50)).toBe(true);
    expect(regions['경기도 가평군'].price.at(-1)).toBeNull();
    expect(regions['인천광역시 서구']?.price.at(-1) ?? null).toBeNull();
  });
});

describe('개발사업 ID', () => {
  const ids = new Map(DEVELOPMENT_FACTS.map((f) => [f.rawName, f.id]));
  const of = (rows: [string, string][]) => canonicalProjects(rows.map(([region, project_name]) => ({ region, project_name })), (n: string) => ids.get(n));
  it('되풀이된 행은 하나로, 다른 사업과 다른 지역은 따로 센다', () => {
    const [a, b] = DEVELOPMENT_FACTS.map((f) => f.rawName);
    const out = of([...Array(8).fill(['강남', a]), ['강남', b], ['서초', a], ['서초', '새 사업 1'], ['서초', '새  사업 1'], ['서초', '새 사업 2']] as [string, string][]);
    expect(out.get('강남')).toHaveLength(2);
    expect(out.get('서초')).toHaveLength(3);
  });
  it('실제 자료: 136행이 12개 사업이고, 8건으로 센 9곳은 1건이다', () => {
    const out = canonicalProjects(snapshot.development, (n: string) => ids.get(n));
    expect(snapshot.development).toHaveLength(136);
    expect(new Set([...out.values()].flat()).size).toBe(12);
    const inputs = snapshot.regions.map((r: { region: string }) => scoreInput(r, out.get(r.region) ?? [], snapshot.monthly[r.region], snapshot.miscoded[r.region], '2026-12-25'));
    const inflated = inputs.filter((i: { counted: number; projects: string[] }) => i.counted > i.projects.length);
    expect(inflated.map((i: { counted: number; projects: string[] }) => [i.counted, i.projects.length])).toEqual(Array(9).fill([8, 1]));
    expect(inputs.every((i: { blocked: string[] }) => i.blocked.length > 0)).toBe(true);
  });
});

describe('단지 이름', () => {
  it('표기만 다른 이름은 같고, 단지 번호나 낱말이 다르면 다르다', () => {
    expect(nameKey('길음뉴타운2단지(푸르지오)')).toBe(nameKey('길음뉴타운2단지 푸르지오 아파트'));
    expect(nameKey('선사현대')).toBe(nameKey('선사현대아파트'));
    expect(nameKey('e편한세상신촌1단지')).not.toBe(nameKey('e편한세상신촌2단지'));
    expect(nameKey('유원제일')).not.toBe(nameKey('e편한세상 당산 리버파크'));
  });
});

describe('단지 한 줄 갱신', () => {
  const sale = (day: string, price: number, over = {}) => ({ day, price, area: 84.9, cancelled: false, ...over });
  const old = { latestPrice: 10, latestArea: 84.9, latestDate: '2026-04-01', avgPrice: 9.5, tradeCount: 2, jeonse: 5, jeonseRate: 52.6 };
  const sales = [sale('2025-02-01', 9), sale('2026-04-01', 10), sale('2026-11-01', 11), sale('2026-11-02', 99, { cancelled: true })];
  const rents = [{ day: '2025-05-01', deposit: 5 }, { day: '2026-10-01', deposit: 6 }];
  it('앞 값을 다시 만들 수 있으면 취소를 빼고 새로 계산한다', () => {
    expect(refreshRow(old, sales, rents, '2026-06-10')).toEqual({ row: { latestPrice: 11, latestArea: 84.9, latestDate: '2026-11-01', avgPrice: 10, tradeCount: 3, jeonse: 5.5, jeonseRate: 55 } });
  });
  it('전세가율이 10~120% 를 벗어나면 전세를 비운다', () => {
    const got = refreshRow({ ...old, jeonse: 0, jeonseRate: 0 }, sales, [{ day: '2026-10-01', deposit: 13 }], '2026-06-10');
    expect(got.row).toMatchObject({ jeonse: 0, jeonseRate: 0, avgPrice: 10 });
  });
  it.each([
    ['유효한 거래 없음', old, [sale('2026-04-01', 10, { cancelled: true })], rents],
    ['거래 건수가 맞지 않음', { ...old, tradeCount: 40 }, sales, rents],
    ['마지막 거래가 공식 자료에 없음', { ...old, latestPrice: 12 }, sales, rents],
    ['평균 매매가가 맞지 않음', { ...old, avgPrice: 12 }, sales, rents],
    ['전세 평균이 맞지 않음', old, sales, []],
  ])('%s 이면 앞 값을 둔다', (why, o, s, r) => {
    expect(refreshRow(o, s, r, '2026-06-10')).toEqual({ keep: why });
  });
});

describe('거래를 세는 방식', () => {
  it('같은 날·면적·층·금액의 신고는 한 건, 하나라도 다르면 따로 센다', () => {
    const a = { day: '2026-01-02', price: 5, area: 59.9, floor: '3' };
    expect(distinct([a, { ...a }, { ...a, floor: '4' }, { ...a, price: 5.1 }, { ...a, day: '2026-01-03' }, { ...a, area: 60 }])).toHaveLength(5);
  });
  it('단지·차·동 번호가 서로 다르면 다른 단지다', () => {
    expect([numbersClash('주공1', '주공2'), numbersClash('선경1차', '선경2차'), numbersClash('현대6단지', '현대7단지'), numbersClash('마포태영', '대흥동태영아파트'), numbersClash('e편한세상1단지', 'e편한세상')]).toEqual([true, true, true, false, false]);
  });
});

describe('공식 지번으로 잇기', () => {
  const lot = (name: string, day: string, price: number, over = {}) => ({ name, year: '2001', day, price, area: 84.9, floor: '3', cancelled: false, ...over });
  const old = { name: '가나', buildYear: 2001, latestPrice: 10, latestArea: 84.9, latestDate: '2026-05-01', avgPrice: 9.5, tradeCount: 2, jeonse: 0, jeonseRate: 0 };
  const sales = [lot('가나', '2025-02-01', 9), lot('다라마을', '2026-05-01', 10), lot('가나', '2026-11-01', 11)];
  const cut = '2026-06-10';
  it('한 지번·한 건축년도의 다른 표기는 합치고, 앞 거래가 다 있으면 새로 계산한다', () => {
    expect(refreshByParcel(old, sales, [], cut, ['가나'])).toMatchObject({ full: true, row: { tradeCount: 3, latestDate: '2026-11-01', avgPrice: 10 } });
  });
  it('같은 지번에 앱의 다른 단지가 있고 누구 것인지 모르는 이름이 섞이면 나누지 않는다', () => {
    expect(refreshByParcel(old, sales, [], cut, ['가나', '사아'])).toEqual({ keep: '한 지번에 여러 단지가 있어 나눌 수 없음' });
    const split = refreshByParcel(old, [lot('가나', '2025-02-01', 9), lot('가나', '2026-05-01', 10), lot('사아', '2026-11-01', 50)], [], cut, ['가나', '사아']);
    expect(split.row).toMatchObject({ tradeCount: 2, latestPrice: 10 });
  });
  it('번호가 다른 단지의 거래를 합치지 않는다', () => {
    const got = refreshByParcel({ ...old, name: '주공1' }, [lot('주공1', '2026-05-01', 10), lot('주공2', '2026-11-01', 5)], [], cut, ['주공1']);
    expect(got).toEqual({ keep: '한 지번에 여러 단지가 있어 나눌 수 없음' });
  });
  it.each([
    ['공식 지번에 아파트 거래 없음', old, []],
    ['건축년도가 다름', { ...old, buildYear: 1990 }, sales],
    ['공식 거래가 앞 집계보다 많음', old, [...sales, ...[1, 2, 3, 4].map((d) => lot('가나', `2025-03-0${d}`, 9))]],
    ['유효한 거래 없음', old, sales.map((s) => ({ ...s, cancelled: true }))],
  ])('%s 이면 앞 값을 둔다', (why, o, s) => {
    expect(refreshByParcel(o, s, [], cut, ['가나'])).toEqual({ keep: why });
  });
  it('공식 파일에 거래가 덜 있으면 평균·건수는 두고 더 최근 거래만 옮긴다', () => {
    expect(refreshByParcel({ ...old, tradeCount: 30 }, sales, [], cut, ['가나'])).toEqual({ keep: '공식 파일에 거래가 덜 들어 있음', latest: { latestPrice: 11, latestArea: 84.9, latestDate: '2026-11-01' } });
    expect(refreshByParcel({ ...old, tradeCount: 30 }, sales.slice(0, 2), [], cut, ['가나'])).toEqual({ keep: '공식 파일에 거래가 덜 들어 있음' });
  });
  it('앞에서 센 전세를 찾지 못하면 지우지 않는다', () => {
    expect(refreshByParcel({ ...old, jeonse: 5 }, sales, [], cut, ['가나'])).toMatchObject({ keep: '전세 거래를 공식 파일에서 찾지 못함' });
  });
});

describe('국토부 파일로 갱신', () => {
  let dir = '';
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'kre-')); });
  afterEach(() => rmSync(dir, { recursive: true }));
  const region = '경기도 수원시 영통구';
  const csv = (name: string, lines: string[]) => { const f = join(dir, name); writeFileSync(f, execFileSync('iconv', ['-f', 'UTF-8', '-t', 'CP949'], { input: lines.join('\r\n') })); return f; };
  const run = (sales: string[], rents: string[]) => {
    const file = join(dir, 'apts.json');
    const before = JSON.stringify({
      cols: ['name', 'region', 'dong', 'lng', 'lat', 'buildYear', 'latestPrice', 'latestArea', 'latestDate', 'avgPrice', 'tradeCount', 'jeonse', 'jeonseRate', 'households'],
      rows: [['가나', region, '매탄동', 127, 37, 2000, 5, 59.9, '2026-05-02', 5, 1, 3, 60, 0], ['다라', '경기도 부천시', '중동', 126, 37, 2000, 5, 59.9, '2026-05-02', 5, 1, 0, 0, 0]],
    });
    writeFileSync(file, before);
    const s = csv('s.csv', ['"□ 본 서비스는 참고용입니다"', '"시군구","번지","본번","부번","단지명","전용면적(㎡)","계약년월","계약일","거래금액(만원)","해제사유발생일","층","건축년도"', ...sales.map((l) => (l.split('","').length > 5 ? `${l},"3","2000"` : l))]);
    const r = csv('r.csv', ['"시군구","본번","부번","단지명","전월세구분","전용면적(㎡)","계약년월","계약일","보증금(만원)","층","건축년도"', ...rents.map((l) => `${l},"3","2000"`)]);
    const go = () => execFileSync('node', [new URL('scripts/refresh-trades.mjs', root).pathname, `molitSales=${s}`, `molitRents=${r}`, `regions=${region}`, 'asof=2026-12-24', `file=${file}`], { stdio: 'pipe' });
    return { go, before, after: () => readFileSync(file, 'utf8') };
  };
  const rent = `"${region} 매탄동","0010","0000","가나","전세","59.9","202605","1","30,000"`;
  const first = `"${region} 매탄동","10","0010","0000","가나","59.9","202605","2","50,000","-"`;
  it('만원·쉼표·취소를 읽고, 고른 지역만 바꾸며 기준일을 적는다', () => {
    const t = run([first, `"${region} 매탄동","10","0010","0000","가나","59.9","202611","9","60,000",""`, `"${region} 매탄동","10","0010","0000","가나","59.9","202612","1","90,000","20261205"`], [rent, rent.replace('전세', '월세').replace('30,000', '1,000')]);
    t.go();
    const out = JSON.parse(t.after());
    expect(out.rows[0].slice(6)).toEqual([6, 59.9, '2026-11-09', 5.5, 2, 3, 54.5, 0, 1]);
    expect(out.rows[1]).toEqual(JSON.parse(t.before).rows[1]);
    expect(out.coverage[region]).toMatchObject({ through: '2026-11-09', before: '2026-05-02', updated: 1, kept: 0, source: 'molit' });
  });
  it.each([
    ['금액이 다른 파일', [first.replace('50,000', '80,000')], '곳만 맞음'],
    ['기준일보다 뒤의 거래', [first, first.replace('202605', '202701')], '기준일보다 뒤'],
    ['칸이 밀린 줄', [first, `"${region} 매탄동","10"`], '칸 수가 다른'],
  ])('%s 이면 멈추고 앞 파일을 그대로 둔다', (_, sales, message) => {
    const t = run(sales, [rent]);
    expect(t.go).toThrow(message);
    expect(t.after()).toBe(t.before);
  });
});

describe('단지 저장본', () => {
  const { cols, rows, coverage, sources, reasons, identity, sharedAddress } = read('sudogwon-apts.json');
  it('서울 25개 구만 공식 파일로 갱신했고, 갱신하지 않은 줄마다 이유가 있다', () => {
    expect(cols).toHaveLength(16);
    expect(rows).toHaveLength(13474);
    expect(Object.keys(coverage)).toHaveLength(25);
    expect(rows.filter((r: unknown[]) => r[14] === 1)).toHaveLength(6403);
    expect(rows.filter((r: unknown[]) => r[14] === 0)).toHaveLength(374);
    expect(rows.filter((r: unknown[]) => r[14] === 2)).toHaveLength(306);
    expect(rows.every((r: number[]) => (r[14] === 0 || r[14] === 2 ? Boolean(reasons[r[15]]) : r.length < 16))).toBe(true);
    expect(rows.every((r: string[]) => r[1].startsWith('서울특별시 ') || r.length === 14)).toBe(true);
    expect(rows.every((r: string[]) => r[8] <= sources.seoul.date)).toBe(true);
  });
  it('주소록에서 한 곳으로 정해지지 않은 단지를 빠짐없이 적고, 합친 거래는 그대로 둔다', () => {
    const book = read('apt-addresses.json').regions;
    const want = Object.fromEntries(rows.map((r: string[]) => [`${r[1]}|${r[2]}|${r[0]}`, book[r[1]]?.[r[2]]?.[r[0]]]).filter(([, e]: [string, unknown]) => !Array.isArray(e)).map(([k, e]: [string, number | undefined]) => [k, e ?? 0]));
    expect(identity).toEqual(want);
    const of = (region: string, dong: string, name: string) => [identity[`${region}|${dong}|${name}`], rows.find((r: string[]) => r[0] === name && r[1] === region && r[2] === dong)[10]];
    expect(of('서울특별시 강동구', '길동', '다성이즈빌')).toEqual([-6, 28]);
    expect(of('서울특별시 강서구', '화곡동', '남광아파트')).toEqual([-2, 36]);
    expect(identity['서울특별시 동작구|흑석동|흑석리버파크자이']).toBe(0);
    expect(identity['서울특별시 마포구|아현동|더클래시']).toBeUndefined();
    expect(Object.keys(identity)).toHaveLength(137);
  });
  it('주소를 함께 쓰는 단지는 따로 적고, 거래는 합산으로 다루지 않는다', () => {
    const book = read('apt-addresses.json').regions;
    expect(sharedAddress).toEqual(rows.filter((r: string[]) => book[r[1]]?.[r[2]]?.[r[0]]?.[8]).map((r: string[]) => `${r[1]}|${r[2]}|${r[0]}`));
    expect(sharedAddress).toHaveLength(293);
    for (const k of sharedAddress) expect(identity[k]).toBeUndefined();
    const trades = (name: string) => rows.find((r: string[]) => r[0] === name && r[2] === '와부읍덕소리')[10];
    expect([trades('강산마을코오롱대성'), trades('강산마을코오롱대성107동')].reduce((a, b) => a + b)).toBe(122);
  });
});
