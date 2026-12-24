import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 형식 선언이 없는 생성 도구
import { decide as decideRaw } from '../../scripts/address-rules.mjs';
import { AddressBook, type AddressBookData } from '../../src/addressBook';

type Row = { id: string; lot: string; road: string; names: string[]; year: number; buildings: number; households: number };
type Found = { rule?: string; row?: Row; why?: string; count?: number; mixed?: boolean; parcels?: string[] };
const decide = (name: string, year: number, at: Record<string, unknown>): Found => decideRaw({ name, year }, { pool: [], ...at }, 2025);
let n = 0;
const row = (lot: string, name: string | string[], year: number, more: Partial<Row> = {}): Row =>
  ({ id: `id${++n}`, lot, road: `길 ${n}`, names: [name].flat(), year, buildings: 1, households: 100, ...more });
const deals = (...lots: [string, number][]) => lots.map(([lot, year]) => ({ lot, year }));

describe('같은 이름이 여러 지번', () => {
  const pool = [row('917-5', '남광아파트', 2015), row('920-15', '남광아파트', 2017)];
  it('건축년도가 하나만 맞아도 연도만으로는 고르지 않는다', () => {
    expect(decide('남광아파트', 2015, { pool })).toEqual({ why: 'same-name', count: 2, mixed: false });
  });
  it('거래가 여러 단지에 걸치면 섞였다고 밝히고, 한 지번뿐이면 그곳으로 정한다', () => {
    const traded = new Set(['917-5', '920-15']);
    expect(decide('남광아파트', 2015, { pool, traded, own: deals(['917-5', 2015], ['920-15', 2017]) })).toEqual({ why: 'same-name', count: 2, mixed: true });
    expect(decide('남광아파트', 2015, { pool, traded, own: deals(['917-5', 2015]) })).toMatchObject({ rule: 'trades', row: { lot: '917-5' } });
    // 거래 지번의 승인연도가 앱과 다르면 정하지 않는다
    expect(decide('남광아파트', 2015, { pool, traded, own: deals(['920-15', 2017]) }).row).toBeUndefined();
  });
  it('사업 전 지번으로 신고된 거래는, 거래가 있는 후보가 하나일 때만', () => {
    const own = deals(['280', 2019]), sale = [row('1823', '파크힐스', 2019), row('1824', '파크힐스', 2019)];
    expect(decide('파크힐스', 2019, { pool: sale, own, traded: new Set(['280', '1823']) })).toMatchObject({ rule: 'trades', row: { lot: '1823' } });
    expect(decide('파크힐스', 2019, { pool: sale, own, traded: new Set(['280', '1823', '1824']) }).row).toBeUndefined();
  });
  it('식별번호가 달라도 단지코드 하나의 동수·세대수가 합과 같으면 필지를 모두 남긴다', () => {
    const parts = [row('806', '그랑자이', 2020, { buildings: 10, households: 900 }), row('807', '그랑자이', 2020, { buildings: 3, households: 132 })];
    const code = { id: 'A1', name: '그랑자이아파트', year: 2020, road: '대흥로 175', buildings: 13, households: 1032 };
    expect(decide('그랑자이', 2020, { pool: parts, complexes: [code] })).toMatchObject({ rule: 'complex', parcels: ['806', '807'], row: { road: '대흥로 175' } });
    for (const bad of [{ ...code, households: 1169 }, { ...code, buildings: 12 }, { ...code, year: 2019 }])
      expect(decide('그랑자이', 2020, { pool: parts, complexes: [bad] }).why).toBe('same-name');
    expect(decide('그랑자이', 2020, { pool: parts, complexes: [code, { ...code, id: 'A2' }] }).why).toBe('same-name');
  });
});

describe('표기만 다른 이름', () => {
  it('로마자 병기·낱말 순서·괄호 지번', () => {
    expect(decide('미사강변 골든 센트로', 2014, { pool: [row('1162', '미사강변골든센트로(GOLDENCENTRO)', 2014)] }).rule).toBe('gloss');
    expect(decide('옥빛마을(주공)15', 1997, { pool: [row('1127', '옥빛마을15단지(주공)', 1997)] }).rule).toBe('order');
    expect(decide('현대(124-1)', 1993, { pool: [row('124-1', '산곡5차현대', 1993)] }).rule).toBe('written-lot');
  });
  it('연도가 다르거나, 후보가 둘이거나, 단지와 차수가 다르거나, 일부만 닮으면 잇지 않는다', () => {
    const none = (name: string, year: number, ...pool: Row[]) => expect(decide(name, year, { pool })).toEqual({ why: 'not-listed' });
    none('옥빛마을(주공)15', 1997, row('1127', '옥빛마을15단지(주공)', 1998));
    none('옥빛마을(주공)15', 1997, row('1', '옥빛마을15단지(주공)', 1997), row('2', '옥빛마을(주공)15단지', 1997));
    none('현대1차', 1997, row('1', '현대1단지', 1997));
    none('동일센타시아', 2024, row('779', '남구로역동일센타시아', 2024));
    none('하남힐즈파크푸르지오2단지', 2018, row('626', '미사힐즈파크푸르지오2단지', 2018));
  });
  it('단지 번호 없는 마을 이름은 시청 자료도 같은 한 곳일 때만', () => {
    const pool = [row('858', '달빛마을1단지(극동)', 1995)];
    const c = (name: string, lot: string) => ({ name, lot, year: 1995 });
    expect(decide('달빛마을(극동)', 1995, { pool }).row).toBeUndefined();
    expect(decide('달빛마을(극동)', 1995, { pool, city: [c('달빛마을1단지(극동)', '858'), c('달빛마을3단지(극동)', '865')] }).row).toBeUndefined();
    expect(decide('달빛마을(극동)', 1995, { pool, city: [c('달빛마을1단지(극동)', '858')] })).toMatchObject({ rule: 'village', row: { lot: '858' } });
  });
});

describe('주소가 겹치거나 임시인 행', () => {
  it('지번이 임시면 도로명만 쓰고, 그 도로명을 다른 단지도 쓰면 정하지 않는다', () => {
    const one = row('', '퍼스트월드1단지', 2025, { road: '고풍로 161' });
    expect(decide('퍼스트월드1단지', 2025, { pool: [one] })).toMatchObject({ rule: 'exact', row: { lot: '', road: '고풍로 161' } });
    expect(decide('퍼스트월드1단지', 2025, { pool: [one, row('', '퍼스트월드2단지', 2025, { road: '고풍로 161' })] })).toEqual({ why: 'not-listed' });
  });
  it('이름이 달라 규칙으로 찾은 곳은 옆 단지와 겹치는 도로명을 버린다', () => {
    const pool = [row('998', '옥빛마을15단지(풍산)', 1996, { road: '화신로 233' }), row('1127', '옥빛마을15단지(주공)', 1997, { road: '화신로 233' })];
    expect(decide('옥빛마을(풍산)15', 1996, { pool })).toMatchObject({ row: { lot: '998', road: '' } });
  });
});

describe('별칭과 신축', () => {
  const pool = [row('75-2', '인덕원센트럴푸르지오', 2001, { id: '41173100006707' })];
  it('별칭은 식별번호와 연도가 공식 자료와 맞을 때만', () => {
    const a = { name: '인덕원대우', year: 2001, id: '41173100006707' };
    expect(decide('인덕원대우', 2001, { pool, aliases: [a] })).toMatchObject({ rule: 'alias', row: { lot: '75-2' } });
    expect(decide('인덕원대우', 2002, { pool, aliases: [a] }).row).toBeUndefined();
    expect(decide('인덕원대우', 2001, { pool, aliases: [{ ...a, id: '없음' }] }).row).toBeUndefined();
  });
  it('서울 거래에 여러 지번이 섞여 있어도, 확인해 둔 별칭이 식별번호와 연도까지 맞으면 쓴다', () => {
    const at = { pool: [row('804', '마포더클래시', 2022, { id: '1' })], own: deals(['662', 0], ['804', 2022]) };
    expect(decide('더클래시', 2022, at).row).toBeUndefined();
    expect(decide('더클래시', 2022, { ...at, aliases: [{ name: '더클래시', year: 2022, id: '1' }] })).toMatchObject({ rule: 'alias', row: { lot: '804' } });
  });
  it('공식 자료보다 새 단지는 거래 두 건 이상이 같은 지번일 때만', () => {
    expect(decide('그린나래', 2026, { pool, own: deals(['187-1', 2026], ['187-1', 2026]) })).toMatchObject({ rule: 'new', row: { lot: '187-1' } });
    expect(decide('그린나래', 2026, { pool, own: deals(['187-1', 2026]) }).row).toBeUndefined();
    expect(decide('옛단지', 2004, { pool, own: deals(['1', 2004], ['1', 2004]) }).row).toBeUndefined();
  });
});

describe('공식 이력의 옛 이름', () => {
  const pool = [row('559', '동문디이스트2단지', 2019, { id: 'a' }), row('595', '동문디이스트4단지', 2019, { id: 'b' })];
  const former = [{ id: 'a', from: '동문굿모닝힐2단지', to: '동문디이스트2단지' }, { id: 'b', from: '동문굿모닝힐4단지', to: '동문디이스트4단지' }];
  it('같은 식별번호가 예전에 쓴 이름이고 연도가 같으면 그 단지다', () => {
    expect(decide('동문굿모닝힐2단지', 2019, { pool }).row).toBeUndefined();
    expect(decide('동문굿모닝힐2단지', 2019, { pool, former })).toMatchObject({ rule: 'renamed', row: { lot: '559' } });
    expect(decide('동문굿모닝힐4단지', 2019, { pool, former })).toMatchObject({ rule: 'renamed', row: { lot: '595' } });
  });
  it('연도가 다르거나, 이름이 조금만 달라도, 이 동에 없는 식별번호면 정하지 않는다', () => {
    expect(decide('동문굿모닝힐2단지', 2020, { pool, former }).row).toBeUndefined();
    expect(decide('동문굿모닝힐3단지', 2019, { pool, former }).row).toBeUndefined();
    expect(decide('동문굿모닝힐2단지', 2019, { pool, former: [{ ...former[0], id: 'z' }] }).row).toBeUndefined();
  });
  it('두 단지가 같은 옛 이름을 썼거나, 합쳐진 이름이거나, 다른 자료와 어긋나면 정하지 않는다', () => {
    expect(decide('옛이름', 2019, { pool, former: [{ id: 'a', from: '옛이름', to: 'x' }, { id: 'b', from: '옛이름', to: 'y' }] }).row).toBeUndefined();
    expect(decide('주공4', 1992, { pool: [row('829', '주공3,4', 1992, { id: 'a' })], former: [{ id: 'a', from: '주공4', to: '주공3,4' }] }).row).toBeUndefined();
    expect(decide('현대(824-5)', 2002, { pool: [row('824-1', '현대', 2002, { id: 'a' }), row('824-5', '현대아파트', 2002, { id: 'b' })], former: [{ id: 'a', from: '현대(824-5)', to: '현대' }] }).row).toBeUndefined();
    expect(decide('달빛마을(극동)', 1995, { pool: [row('858', '달빛마을1단지(극동)', 1995, { id: 'a' })], former: [{ id: 'a', from: '달빛마을(극동)', to: '달빛마을1단지(극동)' }], city: ['1단지', '3단지'].map((n, i) => ({ name: `달빛마을${n}(극동)`, lot: ['858', '865'][i], year: 1995 })) }).row).toBeUndefined();
  });
  it('이름은 같은데 정작 그 이름을 쓰던 단지가 다른 곳이면 정하지 않는다', () => {
    const p = [row('1397-2', '뉴골든(다동)', 1986, { id: 'a', names: ['뉴골든(다동)', '뉴골든아파트'] }), row('1398', '뉴골든(가,나동)', 1986, { id: 'b' })];
    expect(decide('뉴골든', 1986, { pool: p })).toMatchObject({ row: { lot: '1397-2' } });
    expect(decide('뉴골든', 1986, { pool: p, former: [{ id: 'b', from: '뉴골든', to: '뉴골든(가,나동)' }] }).row).toBeUndefined();
  });
});

describe('만들어진 주소록', () => {
  const read = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
  const book = new AddressBook(read('../../public/data/apt-addresses.json') as AddressBookData);
  const at = (region: string, dong: string, name: string) => book.lookup({ region, dong, name });
  it('지적된 단지', () => {
    expect(at('경기도 하남시', '망월동', '미사강변 골든 센트로')).toMatchObject({ address: { lot: '1162' } });
    expect(at('경기도 안양시 동안구', '평촌동', '인덕원대우')).toMatchObject({ address: { lot: '75-2', officialName: '인덕원센트럴푸르지오' } });
    expect(at('경기도 평택시', '지제동', '지제역더샵센트럴시티')).toMatchObject({ address: { lot: '', road: '지제동삭1로 41' } });
    expect(at('경기도 김포시', '고촌읍신곡리', '캐슬앤파밀리에시티 2단지')).toMatchObject({ address: { road: '수기로 136' } });
    expect(at('서울특별시 마포구', '대흥동', '마포그랑자이')).toMatchObject({ address: { parcels: ['806', '807'], point: { source: { name: '서울시 공동주택 아파트 정보' } } } });
    expect(at('서울특별시 성동구', '금호동1가', '이편한세상금호파크힐스')).toMatchObject({ address: { lot: '1823' } });
  });
  it('이름이 바뀐 단지와 확인한 별칭', () => {
    const now = (region: string, dong: string, name: string, lot: string, road: string, officialName: string) => expect(at(region, dong, name)).toMatchObject({ status: 'confirmed', address: { lot, road, officialName } });
    now('서울특별시 강남구', '개포동', '성원대치2단지아파트', '12', '개포로109길 9', '성원대치2단지일반분양(11개동)');
    now('서울특별시 강남구', '개포동', '삼익대청아파트', '12', '개포로109길 21', '삼익대청아파트301동~306동');
    now('경기도 남양주시', '진접읍금곡리', '예당마을신안인스빌', '1117', '해밀예당1로 272', '진접역신안인스빌');
    now('경기도 평택시', '칠원동', '평택지제역동문굿모닝힐맘시티2단지', '559', '신촌3로 12', '평택지제역동문디이스트2단지');
    now('경기도 평택시', '칠원동', '평택지제역동문굿모닝힐맘시티4단지', '595', '신촌5로 56', '평택지제역동문디이스트4단지');
    now('서울특별시 마포구', '아현동', '더클래시', '804', '신촌로28길 50', '마포더클래시');
    now('서울특별시 서초구', '서초동', '더샵서초', '1445-14', '서초중앙로2길 21', '더샾서초');
    now('경기도 남양주시', '와부읍덕소리', '강산마을코오롱대성', '145-4', '덕소로97번길 69', '강산마을코오롱대성(대성유니드)');
  });
  it('도로명이 다른 단지와 지번을 나눠 쓰는 곳은 도로명으로만 찾게 표시한다', () => {
    expect(at('서울특별시 강남구', '개포동', '삼익대청아파트')).toMatchObject({ address: { roadOnly: true } });
    expect(at('경기도 광명시', '철산동', '도덕파크타운1단지')).toMatchObject({ address: { roadOnly: true } });
    // 공식 좌표가 있으면 주소로 찾을 일이 없다.
    expect(at('서울특별시 강남구', '개포동', '성원대치2단지아파트')).not.toHaveProperty('address.roadOnly');
    expect(at('경기도 평택시', '칠원동', '평택지제역동문굿모닝힐맘시티2단지')).not.toHaveProperty('address.roadOnly');
  });
  it('정할 수 없는 곳은 그대로 미확인', () => {
    expect(at('경기도 안양시 동안구', '관양동', '공작아파트')).toEqual({ status: 'same-name', count: 3 });
    expect(at('경기도 시흥시', '장곡동', '숲속마을')).toEqual({ status: 'same-name', count: 2 });
    expect(at('경기도 안양시 동안구', '비산동', '관악')).toEqual({ status: 'same-name', count: 3 });
    expect(at('서울특별시 강동구', '길동', '다성이즈빌')).toMatchObject({ status: 'same-name', mixed: true });
    expect(at('경기도 고양시 덕양구', '화정동', '달빛마을(극동)')).toEqual({ status: 'not-listed' });
    for (const [region, dong, name] of [['경기도 평택시', '합정동', '주공4'], ['경기도 평택시', '안중읍현화리', '현대(824-5)'], ['경기도 안양시 동안구', '관양동', '뉴골든'], ['경기도 평택시', '세교동', '힐스테이트평택3차(3-1블록)']]) expect(at(region, dong, name)).toEqual({ status: 'not-listed' });
    expect(at('경기도 고양시 일산동구', '풍동', '더샵일산퍼스트월드2단지')).toEqual({ status: 'not-listed' });
  });
  it('별칭마다 식별번호·근거·출처·기준일·이용조건이 있다', () => {
    const f = read('../../scripts/address-aliases.json');
    expect(f.license).toContain('제한 없음');
    for (const a of f.aliases) {
      expect(a.id).toMatch(/^\d{14}$/);
      expect(a.basis.length).toBeGreaterThan(10);
      expect(a.source.length).toBeGreaterThan(0);
      for (const s of a.source) expect(f.sources[s]).toMatch(/\d{4}-\d\d-\d\d https:\/\//);
      for (const s of a.reference ?? []) expect(f.references[s]).toMatch(/\d{4}-\d\d-\d\d https:\/\//);
      expect(at(a.region, a.dong, a.name).status).toBe('confirmed');
    }
  });
});
