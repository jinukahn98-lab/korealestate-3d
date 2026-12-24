/**
 * 공식 단지 자료로 앱 단지의 주소를 확정한다.
 *   node scripts/build-addresses.mjs reb=<csv>@<기준일> [이름=<csv>[,<csv>…]@<기준일> …]
 *
 * reb      한국부동산원 공동주택 단지 식별정보_기본정보  https://www.data.go.kr/data/15106861/fileData.do
 * names    한국부동산원 공동주택 단지 식별정보_단지명 이력정보  https://www.data.go.kr/data/15106867/fileData.do
 * seoul    서울시 공동주택 아파트 정보(좌표 있음)        https://data.seoul.go.kr/dataList/OA-15818/S/1/datasetView.do
 * trades   서울시 부동산 실거래가 정보(접수연도별 파일)  https://data.seoul.go.kr/dataList/OA-21275/S/1/datasetView.do
 * bupyeong·seohae·goyang·seongnam·suwon·uiwang  시·구청 공동주택 현황 (주소는 아래 CITY 표)
 * 모두 무료, 이용허락범위 제한 없음. 경기도 공동주택 현황(15061512)은 변경금지(제4유형)라 쓰지 않는다.
 * 어느 단지인지 정하는 규칙은 address-rules.mjs, 사람이 확인한 별칭과 근거는 address-aliases.json.
 * 좌표 규칙(서울): 도로명·법정동·준공년도가 모두 같고, 적힌 지번이 있으면 그것도 같고, 좌표가 하나뿐이며,
 *       다른 도로명과 좌표를 나눠 쓰지 않고, 해당 구 경계 안일 때만 좌표를 준다.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { FLAGSHIP_COMPLEXES } from '../src/complexes.ts';
import { decide, norm } from './address-rules.mjs';
import { campus, ownPoint, rentalTwin, siblings } from './shared-address.mjs';
import { locationKind, locationMetrics } from './location-metrics.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^(reb|names|seoul|trades|bupyeong|seohae|goyang|seongnam|suwon|uiwang)=(.+)@(\d{4}-\d\d-\d\d)$/);
  if (!m) throw new Error(`알 수 없는 값: ${a}`);
  return [m[1], { file: m[2], date: m[3] }];
}));
if (!args.reb) throw new Error('reb=<csv>@<기준일> 이 필요합니다.');
const { file, date: baseDate } = args.reb;
const DATA = new URL('../public/data/', import.meta.url);

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell.trim()]);
  return rows;
}

/** '경기도 수원장안구 …' → '경기도 수원시 장안구 …' */
const fixCity = (a) => a.replace(/^경기도 (수원|성남|안양|부천|안산|고양|용인|화성)(?!시)(\S+구) /, '경기도 $1시 $2 ');
function splitAddress(address) {
  // 준공 직후에는 지번 자리에 '가-', 'BL-1' 같은 임시 표기가 온다. 이때는 도로명만 주소로 쓴다.
  const m = fixCity(address).trim().match(/^(.+?)\s+((?:산\s*)?\d+(?:-\d+)?|(?:가|BL)-?[\d-]*)$/);
  if (!m) return null;
  const words = m[1].split(/\s+/);
  let i = 1;
  while (i < words.length - 1 && i < 3 && /[시군구]$/.test(words[i])) i++;
  return { region: words.slice(0, i).join(' '), dong: words.slice(i).join(''), lot: /^(가|BL)/.test(m[2]) ? '' : m[2].replace(/산\s*/, '산') };
}

function decode(path) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)); }
  catch { return execFileSync('iconv', ['-f', 'CP949', '-t', 'UTF-8', path], { encoding: 'utf8', maxBuffer: 1 << 28 }); } // Node 의 euc-kr 은 '샾' 같은 확장 한글을 깨뜨린다
}
function readTable(path, needed) {
  const [h, ...rows] = parseCsv(decode(path));
  for (const n of needed) if (!h.includes(n)) throw new Error(`${path}: 열이 없습니다: ${n}`);
  return rows.map((r) => Object.fromEntries(needed.map((n) => [n, r[h.indexOf(n)] ?? ''])));
}
const [head, ...body] = parseCsv(decode(file));
const col = Object.fromEntries(head.map((h, i) => [h, i]));
for (const need of ['필지고유번호', '주소', '단지명_공시가격', '단지명_건축물대장', '단지명_도로명주소', '단지종류', '사용승인일', '도로명주소', '단지고유번호', '동수', '세대수'])
  if (!(need in col)) throw new Error(`열이 없습니다: ${need}`);

const byDong = new Map();
let approvedThrough = '';
for (const r of body) {
  if (r[col['단지종류']] !== '1') continue; // 아파트만
  const at = splitAddress(r[col['주소']] ?? '');
  if (!at) continue;
  // 필지고유번호는 부번이 늘 0000 이라 고유 필지 판정에 쓸 수 없다. 본번이 주소와 어긋나는 행만 거른다.
  if (at.lot && Number(r[col['필지고유번호']].slice(11, 15)) !== Number(at.lot.match(/\d+/)[0])) continue;
  const names = [r[col['단지명_공시가격']], r[col['단지명_건축물대장']], r[col['단지명_도로명주소']]];
  const approved = r[col['사용승인일']];
  if (approved > approvedThrough) approvedThrough = approved;
  const key = `${at.region}|${at.dong}`;
  if (!byDong.has(key)) byDong.set(key, []);
  byDong.get(key).push({ ...at, id: r[col['단지고유번호']].trim(), names, buildings: Number(r[col['동수']]), households: Number(r[col['세대수']]), road: r[col['도로명주소']], approved, year: Number(approved.slice(0, 4)) });
}

/* ---------- 지자체 목록 ---------- */
const sources = [{ name: '한국부동산원 공동주택 단지 식별정보', url: 'https://www.data.go.kr/data/15106861/fileData.do', date: baseDate }];
const addSource = (name, url, date) => sources.push({ name, url, date }) - 1;
const yearOf = (d) => Number((d ?? '').slice(0, 4)) || 0;
const roadOf = (a) => {
  const m = a.trim().match(/([가-힣0-9A-Za-z.·]+(?:로|길)(?:\d+[가-힣]*길)?)\s*(\d+(?:-\d+)?)\s*(?:\(|,|$)/);
  return m ? `${m[1]} ${m[2]}` : '';
};
const tight = (s) => s.replace(/\s+/g, '');
const lotOf = (s) => s.trim().match(/^(\d+(?:-\d+)?)(?:번지)?$/)?.[1] ?? '';

const shapes = new Map();
for (const f of JSON.parse(readFileSync(new URL('korea-sigungu.geojson', DATA), 'utf8')).features)
  if (f.properties?.region) shapes.set(f.properties.region, f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates);
function inside(region, x, y) {
  const inRing = (ring) => ring.reduce((odd, [xi, yi], i) => {
    const [xj, yj] = ring[(i || ring.length) - 1];
    return yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi ? !odd : odd;
  }, false);
  return (shapes.get(region) ?? []).some(([outer, ...holes]) => inRing(outer) && !holes.some(inRing));
}

let seoul = [], seoulId = -1;
if (args.seoul) {
  seoulId = addSource('서울시 공동주택 아파트 정보', 'https://data.seoul.go.kr/dataList/OA-15818/S/1/datasetView.do', args.seoul.date);
  seoul = readTable(args.seoul.file, ['k-아파트명', 'kapt도로명주소', '주소(시군구)', '주소(읍면동)', '나머지주소', 'k-사용검사일-사용승인일', '좌표X', '좌표Y', 'k-아파트코드', 'k-전체동수', 'k-전체세대수'])
    .map((r) => ({
      name: r['k-아파트명'], region: `서울특별시 ${r['주소(시군구)']}`, dong: r['주소(읍면동)'], road: roadOf(r['kapt도로명주소']),
      lot: lotOf(r['나머지주소']), year: yearOf(r['k-사용검사일-사용승인일']), lng: Number(r['좌표X']), lat: Number(r['좌표Y']),
      code: r['k-아파트코드'], buildings: Number(r['k-전체동수']), households: Number(r['k-전체세대수']),
    }))
    .filter((r) => r.road && r.lng && r.lat);
  // 다른 도로명과 똑같은 좌표는 대표값을 채워 넣은 것이라 믿지 않는다.
  const roads = new Map();
  for (const r of seoul) roads.set(`${r.lng},${r.lat}`, (roads.get(`${r.lng},${r.lat}`) ?? new Set()).add(r.region + tight(r.road)));
  for (const r of seoul) r.usable = roads.get(`${r.lng},${r.lat}`).size === 1 && inside(r.region, r.lng, r.lat);
}
/** 공식 주소에 맞는 서울시 좌표. 하나라도 어긋나면 주지 않는다. */
function seoulPoint(region, dong, address, year) {
  const hits = seoul.filter((r) => r.region === region && tight(r.road) === tight(address.road) && r.dong === dong && r.year === year);
  if (!hits.length || hits.some((r) => !r.usable || (r.lot && address.lot && r.lot !== address.lot))) return null;
  return new Set(hits.map((r) => `${r.lng},${r.lat}`)).size === 1 ? [hits[0].lng, hits[0].lat, hits.map((r) => r.code).join('+')] : null;
}

/** 한국부동산원 자료에 없는 단지를 지자체 목록에서 찾는다: 이름·동·년도가 같고 도로명이 하나뿐일 때만. */
const local = seoul.map((r) => ({ ...r, id: seoulId }));
for (const [key, region, name, url, cols] of [
  ['bupyeong', '인천광역시 부평구', '인천 부평구 아파트 현황', 'https://www.data.go.kr/data/3078697/fileData.do', ['아파트명', '소재지도로명주소', '사용검사', '소재지지번주소']],
  ['seohae', '인천광역시 서구', '인천 서해구 공동주택(APT)', 'https://www.data.go.kr/data/3078100/fileData.do', ['아파트명', '소재지(도로명)', '사용검사일']],
]) {
  if (!args[key]) continue;
  const id = addSource(name, url, args[key].date);
  for (const r of readTable(args[key].file, cols)) {
    const m = (cols[3] ? r[cols[3]] : '').match(/(\S+동)\s+(\d+(?:-\d+)?)$/) ?? r[cols[1]].match(/(\S+동)\s+(\d+(?:-\d+)?)\s*$/);
    local.push({
      id, region, name: r[cols[0]].replace(/’/g, "'"), road: roadOf(r[cols[1]]), year: yearOf(r[cols[2]]),
      // 행정동(부평1동)은 법정동(부평동)으로. 동이 안 적힌 행은 좌표를 찾을 때 동을 확인한다.
      dong: (m?.[1] ?? r[cols[1]].match(/\((\S+?동)[,)\s]/)?.[1] ?? '').replace(/\d+동$/, '동'), lot: m?.[2] ?? '',
    });
  }
}
function matchLocal(region, dong, name, year) {
  const hits = local.filter((r) => r.region === region && (!r.dong || r.dong === dong) && norm(r.name) === norm(name));
  if (new Set(hits.map((r) => tight(r.road) + r.lot)).size !== 1 || hits.some((r) => r.year !== year)) return null;
  return hits[0].road || hits[0].lot ? hits[0] : null;
}

/* ---------- 어느 단지인지 가리는 자료 ---------- */
const group = (rows, key) => rows.reduce((m, r) => m.set(key(r), [...(m.get(key(r)) ?? []), r]), new Map());

/** 시청 목록. 이름을 견주어 보거나, 부동산원 자료에 없는 이름의 지번을 찾는다. */
const city = [];
for (const [key, name, url, cols] of [
  ['goyang', '경기도 고양시 공동주택현황', 'https://www.data.go.kr/data/3079630/fileData.do', ['단지명', '지번주소', null, '사용검사일', '세대수']],
  ['seongnam', '경기도 성남시 공동주택현황', 'https://www.data.go.kr/data/15000796/fileData.do', ['단지명', '지번주소', '도로명주소', null, '세대수']],
  ['suwon', '경기도 수원시 공동주택현황', 'https://www.data.go.kr/data/15068914/fileData.do', ['아파트명', '소재지지번주소', '소재지도로명주소', '사용검사일', '세대수']],
  ['uiwang', '경기도 의왕시 공동주택', 'https://www.data.go.kr/data/15086115/fileData.do', ['공동주택명', '지번주소', '도로명주소', '사용검사일자', '세대수']],
]) {
  if (!args[key]) continue;
  const id = addSource(name, url, args[key].date);
  for (const r of readTable(args[key].file, cols.filter(Boolean))) {
    const lot = r[cols[1]].trim().replace(/(동)(?=\d)/, '$1 ');
    const at = splitAddress(/^경기도/.test(lot) ? lot : `경기도 의왕시 ${lot}`);
    // 지번이 둘 이상 적힌 행(330, 331)은 이름 대조에 쓰지 않는다.
    if (at?.lot) city.push({ ...at, id, name: r[cols[0]].trim(), road: cols[2] ? roadOf(r[cols[2]]) : '', year: cols[3] ? yearOf(r[cols[3]]) : 0, households: Number(r[cols[4]]) || 0 });
  }
}

/** 서울 거래: 앱 단지명과 같은 출처(국토부 신고)의 이름이라, 거래에 적힌 지번으로 어느 단지인지 가린다. */
let trades = [], tradesId = -1;
if (args.trades) {
  tradesId = addSource('서울시 부동산 실거래가 정보', 'https://data.seoul.go.kr/dataList/OA-21275/S/1/datasetView.do', args.trades.date);
  trades = args.trades.file.split(',').flatMap((f) => readTable(f, ['자치구명', '법정동명', '지번구분명', '본번', '부번', '건물명', '건축년도', '건물용도']))
    .filter((r) => r['건물용도'] === '아파트' && r['지번구분명'] !== '블럭' && Number(r['본번']))
    .map((r) => ({
      dong: `서울특별시 ${r['자치구명']}|${r['법정동명']}`, name: r['건물명'], year: Number(r['건축년도']) || 0,
      lot: `${r['지번구분명'] === '산' ? '산' : ''}${Number(r['본번'])}${Number(r['부번']) ? `-${Number(r['부번'])}` : ''}`,
    }));
}
const tradesByName = new Map(), tradedLots = new Map();
for (const t of trades) {
  const key = `${t.dong}|${t.name}`;
  if (!tradesByName.has(key)) tradesByName.set(key, []);
  tradesByName.get(key).push(t);
  if (!tradedLots.has(t.dong)) tradedLots.set(t.dong, new Set());
  tradedLots.get(t.dong).add(t.lot);
}
/** 단지고유번호별 옛 이름. 앱의 거래에는 바뀌기 전 이름이 남아 있다. */
const former = new Map();
if (args.names) {
  addSource('한국부동산원 공동주택 단지명 이력정보', 'https://www.data.go.kr/data/15106867/fileData.do', args.names.date);
  for (const r of readTable(args.names.file, ['단지고유번호', '변경전단지명', '변경후단지명'])) {
    const id = r['단지고유번호'].trim();
    former.set(id, [...(former.get(id) ?? []), { id, from: r['변경전단지명'].trim(), to: r['변경후단지명'].trim() }]);
  }
}
const cityByDong = group(city, (c) => `${c.region}|${c.dong}`);
const complexesByDong = group(seoul, (c) => `${c.region}|${c.dong}`);

const ALIASES = JSON.parse(readFileSync(new URL('address-aliases.json', import.meta.url), 'utf8')).aliases;
const usedAliases = new Set();

const apts = JSON.parse(readFileSync(new URL('sudogwon-apts.json', DATA), 'utf8')).rows;
const targets = [
  ...apts.map((r) => [r[1], r[2], r[0], r[5]]),
  ...FLAGSHIP_COMPLEXES.map((c) => [c.region, c.dong, c.name, c.builtYear]),
];
const regions = {};
/** 같은 주소를 쓰는 단지 묶음. 화면용은 { names, campus?, by?, source? }, 대조용은 report 에 식별번호까지 */
const shared = [], sharedAt = new Map(), report = new Map();
const HOW = {
  exact: '이름 같음', name: '표기만 다름', renamed: '단지명 이력의 옛 이름', alias: '확인한 별칭', 'trade-lot': '같은 이름 거래의 지번', trades: '이름 같음, 거래 지번으로 한 곳',
  complex: '이름 같음, 여러 필지의 동수·세대수 합', gloss: '로마자 병기만 다름', order: '낱말 순서만 다름', 'written-lot': '이름에 적힌 지번', 'village-no': '마을·단지 번호',
  village: '마을 이름, 시청 자료로 확인', city: '시청 목록의 이름', new: '거래에 적힌 새 단지 지번', local: '지자체 목록의 이름',
};
const HOW_KEYS = Object.keys(HOW);
/** 앱 단지 줄마다 무엇으로 이었는지. 모르는 칸은 '미확인' 으로 적는다 */
const provenance = [];
const counts = { lotOnly: 0, rules: {} };
targets.forEach(([region, dong, name, year], i) => {
  const key = `${region}|${dong}`;
  const found = decide({ name, year }, {
    pool: byDong.get(key) ?? [], own: tradesByName.get(`${key}|${name}`), traded: tradedLots.get(key) ?? null,
    complexes: complexesByDong.get(key), city: cityByDong.get(key),
    former: (byDong.get(key) ?? []).flatMap((r) => former.get(r.id) ?? []),
    aliases: ALIASES.filter((a) => a.region === region && a.dong === dong),
  }, Number(approvedThrough.slice(0, 4)));
  // 이름이 같은 부동산원 단지가 없으면 이름·동·년도가 같은 지자체 목록이 다른 규칙보다 먼저다.
  const extra = ['same-name', 'year'].includes(found.why) || ['exact', 'name', 'trades', 'complex', 'renamed'].includes(found.rule) ? null : matchLocal(region, dong, name, year);
  const rule = extra ? 'local' : found.rule;
  const hit = extra ?? found.row;
  if (rule === 'alias') usedAliases.add(name);
  const point = found.complex?.usable ? [found.complex.lng, found.complex.lat, found.complex.code] : hit ? seoulPoint(region, dong, hit, year) : null;
  if (i < apts.length && hit) counts.rules[rule] = (counts.rules[rule] ?? 0) + 1;
  // 부동산원 행에 이어졌고 그 행이 하나일 때만 식별번호를 적는다. 지자체 목록·거래로만 이은 곳은 주소만 안다.
  const ids = !hit || extra || !/^\d{14}$/.test(hit.id ?? '') || found.idUnclear ? [] : found.ids ?? [hit.id];
  const proof = { region, dong, name, year, rule, ids, hit, unclear: found.idUnclear, codes: '' };
  if (i < apts.length) provenance.push(proof);
  if (!hit && found.why !== 'same-name') return;
  const names = ((regions[region] ??= {})[dong] ??= {});
  // 같은 이름이 여러 곳이면 개수. 음수는 앱의 거래도 여러 단지가 섞인 것으로 확인된 경우
  if (!hit) { names[name] = found.mixed ? -found.count : found.count; return; }
  // [지번, 도로명, 공식 단지명(앱 이름과 다를 때), 경도, 위도, 주소 출처(0 이 아닐 때), 필지가 여럿일 때 모두, 도로명으로만 찾아야 하면 1, 같은 주소를 쓰는 묶음 번호(shared, 1부터), 한국부동산원 단지고유번호(여럿이면 목록, 모르면 0), 이은 규칙(rules 의 순서)] — 뒤쪽 빈 칸은 뺀다
  const source = extra?.id ?? (rule === 'city' ? hit.id : rule === 'new' ? tradesId : 0);
  const official = found.idUnclear ? name : found.complex?.name ?? hit.name ?? (hit.names[0] || hit.names[1] || hit.names[2]);
  // 한 지번을 도로명이 다른 단지와 나눠 쓰면 지번으로는 어느 단지인지 가릴 수 없다.
  const roadOnly = !extra && hit.lot && hit.road && (byDong.get(key) ?? []).some((r) => r.id !== hit.id && r.lot === hit.lot && tight(r.road) !== tight(hit.road));
  // 지번·도로명이 모두 같은 다른 단지가 있으면 주소로 찾은 점은 이 단지의 위치가 아니다.
  const pool = byDong.get(key) ?? [];
  const own = !extra && !found.parcels && pool.find((r) => r.id === hit.id);
  const others = own ? siblings(own, pool) : [];
  const listed = own ? seoul.filter((r) => r.region === region && r.dong === dong && tight(r.road) === tight(own.road)) : [];
  let at = point, group = 0;
  if (others.length) {
    const mine = ownPoint(own, others, listed);
    if (mine) at = [mine.lng, mine.lat, mine.code];
    else {
      const k = `${key}|${own.lot}|${own.road}`;
      if (!sharedAt.has(k)) {
        const all = pool.filter((r) => r.lot === own.lot && tight(r.road) === tight(own.road));
        const same = campus({ all, dong: pool, listed, city: (cityByDong.get(key) ?? []).filter((c) => c.lot === own.lot) });
        const source = same && { list: seoulId, city: same.row?.id, ledger: 0 }[same.by];
        shared.push({ names: all.map((r) => r.names[0]), ...(same ? { campus: same.name, by: same.by, source } : {}) });
        sharedAt.set(k, shared.length);
        report.set(k, { region, dong, lot: own.lot, road: own.road, result: same ? '공동 단지 대표 지점' : '구분 불가', evidence: same ? { by: same.by, name: same.name, source: `${sources[source].name} ${sources[source].date}` } : null, complexes: all.map((r) => ({ id: r.id, official: r.names[0], ledger: r.names[1], households: r.households, year: r.year })), rows: [] });
      }
      group = sharedAt.get(k);
      const { campus: name } = shared[group - 1];
      const list = listed.length === 1 && listed[0].usable ? listed[0] : null;
      at = name && list ? [list.lng, list.lat, list.code] : null;
      if (i < apts.length) {
        report.get(k).rows.push({ name, app: apts[i][0], id: ids[0] ?? '미확인', official: ids.length ? own.names[0] : '미확인', year, trades: apts[i][10], matched: HOW[rule] ?? rule, former: (ids.length ? former.get(own.id) ?? [] : []).map((f) => f.from) });
      }
    }
  }
  const row = [hit.lot, hit.road, official.trim() === name ? 0 : official.trim(), at?.[0] ?? 0, at?.[1] ?? 0, source, found.parcels ?? 0, roadOnly && !at ? 1 : 0, group, ids.length > 1 ? ids.map(Number) : Number(ids[0] ?? 0), HOW_KEYS.indexOf(rule) + 1];
  proof.codes = at?.[2] ?? ''; proof.source = source;
  while (row.length > 2 && !row.at(-1)) row.pop();
  names[name] = row;
});
// 지번이 다른 단지끼리 공식 좌표 하나를 나눠 쓰면 어느 쪽의 점도 아니다. 도로명도 같으므로 저마다의 지번으로만 찾는다.
const byPoint = group(Object.entries(regions).flatMap(([region, ds]) => Object.entries(ds).flatMap(([dong, ns]) => Object.values(ns).filter((e) => e[3] && e[0] && !e[6] && !e[8]).map((e) => ({ e, at: `${region}|${dong}|${e[3]},${e[4]}` })))), (x) => x.at);
for (const list of byPoint.values()) if (new Set(list.map((x) => x.e[0])).size > 1) for (const { e } of list) { counts.lotOnly++; e[1] = ''; e[3] = e[4] = 0; while (e.length > 2 && !e.at(-1)) e.pop(); }
const stale = ALIASES.filter((a) => !usedAliases.has(a.name));
if (stale.length) throw new Error(`쓰이지 않는 별칭: ${stale.map((a) => a.name).join()}`);

writeFileSync(new URL('apt-addresses.json', DATA), JSON.stringify({
  license: '이용허락범위 제한 없음',
  sources, pointSource: seoulId, approvedThrough, counts: { ...locationMetrics(apts, { regions, shared }), ...counts }, rules: Object.values(HOW), shared, regions,
}));
const KIND = {
  officialPoint: '개별 공식 좌표', lookup: '공식 좌표 없음(고를 때 주소로 찾음)', campusPoint: '공동 단지 대표 지점의 공식 좌표', campusLookup: '공동 단지, 대표 지점 공식 좌표 없음',
  indistinct: '주소 공동 사용, 구분 불가', sameName: '미확인(같은 이름 여러 곳)', mixed: '미확인(거래도 섞임)', notListed: '미확인(공식 자료에 없음)',
};
const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const lines = provenance.map((p) => {
  const e = regions[p.region]?.[p.dong]?.[p.name], ok = Array.isArray(e), src = ok ? sources[p.source] : null, no = '미확인';
  const kind = locationKind(e, shared);
  return [p.region, p.dong, p.name, p.year || no, p.ids.join('+') || no, ok ? HOW[p.rule] : no, ok && !p.unclear ? e[2] || p.name : no, (p.ids.length === 1 && p.hit.approved) || (ok && p.hit.year) || no,
    ok ? e[0] || no : no, ok ? e[1] || no : no, src ? src.name : no, src ? src.date : no, KIND[kind], ['officialPoint', 'campusPoint'].includes(kind) ? p.codes || no : ''].map(cell).join(',');
});
writeFileSync(new URL('../data/address-provenance.csv', import.meta.url), `시군구,동,앱 단지명,앱 건축년도,단지고유번호,이은 방법,공식 단지명,승인일(또는 연도),지번,도로명,주소 출처,출처 기준일,위치 근거,좌표의 서울시 단지코드\n${lines.join('\n')}\n`);
for (const g of report.values()) for (const r of g.rows) { r.name = r.app; delete r.app; }
writeFileSync(new URL('../data/shared-addresses.json', import.meta.url), `${JSON.stringify({ 설명: '지번·도로명이 모두 같은 공식 단지 묶음. 식별번호는 한국부동산원 단지고유번호. by: list 서울시 목록, city 시청 목록, ledger 건축물대장 이름', groups: [...report.values()] }, null, 1)}\n`);
console.log(locationMetrics(apts, { regions, shared }), counts, approvedThrough, '대표 단지', FLAGSHIP_COMPLEXES.filter((c) => Array.isArray(regions[c.region]?.[c.dong]?.[c.name])).map((c) => c.name).join());
