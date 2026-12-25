/** 이 앱의 자료 파일을 분석 형식으로 옮긴다. 값을 만들거나 메우지 않는다. */
import { cohortBlock } from '../cohort';
import { officialRecord, type OfficialBook } from '../officialFacts';
import type { Benchmarks, RealAptComplex } from '../types';
import type { AreaRow, ComplexRecord, Deals, Gap, GapCode, GapState } from './contract';
import { decodeRecord, decodeRow } from './schema';
import { EDITION, SOURCE } from './sources';

const gap = (state: GapState, code: GapCode, why: string): Gap => ({ state, code, why });

function deals(a: RealAptComplex, marks: Benchmarks | null | undefined, through?: string): Deals {
  const why = cohortBlock(a, through);
  if (why) return a.mixedCount ? gap('unknown', 'mixed', why) : a.standing !== 'individual' ? gap('unknown', a.standing, why) : gap('stale', 'old-window', why);
  if (!marks) return marks === undefined ? gap('pending', 'loading', '면적별 거래 자료를 받는 중입니다.') : gap('unknown', 'load-failed', '면적별 거래 자료를 받지 못했습니다.');
  const rows = (marks.regions[a.region]?.[a.dong]?.[a.name]?.[2] ?? []).map(([area, sales, rents, saleSum, rentSum]): AreaRow => ({
    area100: Math.round(area * 100), sale: { enough: true, n: sales, sumMan: saleSum }, rent: rents >= marks.min ? { enough: true, n: rents, sumMan: rentSum } : { enough: false, n: rents },
  }));
  if (!rows.length) return gap('missing', 'no-sample', `전용면적이 똑같은 매매가 ${marks.min}건 이상인 면적이 없습니다.`);
  if (marks.asof !== EDITION.dealsAsof || marks.period.from !== EDITION.window.from || marks.period.to !== EDITION.window.to) return gap('unknown', 'invalid', '거래 자료의 기간이나 신고일이 출처 목록에 등록된 판과 다릅니다.');
  if (!rows.every((r) => decodeRow(r, marks.min))) return gap('unknown', 'invalid', '면적별 거래 자료의 형식이 맞지 않습니다.');
  return { state: 'known', rows, window: { from: marks.period.from, to: marks.period.to }, minSample: marks.min, saleSourceId: SOURCE.sale, rentSourceId: SOURCE.rent, asof: marks.asof };
}

/** 형식에 맞는 얼린 단지만 낸다. 어긋난 한 줄 때문에 다른 단지까지 막히지 않게 그 줄만 모름으로 둔다 */
export function toRecord(a: RealAptComplex, marks: Benchmarks | null | undefined, official: OfficialBook | null | undefined, through?: string): ComplexRecord {
  const c = convert(a, marks, official, through), g = gap('unknown', 'invalid', '자료의 형식이 맞지 않습니다.');
  return decodeRecord(c) ?? { ...c, identity: g, deals: g, households: g, approved: g };
}

/** official 과 marks 는 undefined 면 받는 중, null 이면 받지 못한 것 */
function convert(a: RealAptComplex, marks: Benchmarks | null | undefined, official: OfficialBook | null | undefined, through?: string): ComplexRecord {
  const base = { key: `${a.region}|${a.dong}|${a.name}`, name: a.name, region: a.region, dong: a.dong, deals: deals(a, marks, through) };
  // 공식 번호가 확인되지 않은 동안에는 거래 값도 내지 않는다
  const all = (g: Gap): ComplexRecord => ({ ...base, deals: base.deals.state === 'known' ? g : base.deals, identity: g, households: g, approved: g });
  if (a.mixedCount) return all(gap('unknown', 'mixed', `같은 이름의 단지 ${a.mixedCount}곳을 합친 줄입니다.`));
  if (!official) return all(official === undefined ? gap('pending', 'loading', '공식 단지 정보를 받는 중입니다.') : gap('unknown', 'load-failed', '공식 단지 정보를 받지 못했습니다.'));
  const r = officialRecord({ region: a.region, dong: a.dong, name: a.name, year: a.buildYear }, official.book, official.data);
  if (!r.ok) return all(gap('unknown', r.kind, `${r.why}.`));
  const asof = r.source.date, sourceId = SOURCE.official;
  return { ...base, identity: { state: 'exact', id: r.id, officialName: r.name, sourceId, asof }, households: r.households > 0 ? { state: 'known', value: r.households, sourceId, asof } : gap('missing', 'invalid', '공식 자료의 세대수가 비어 있습니다.'), approved: { state: 'known', value: r.approved, sourceId, asof } };
}
