/**
 * 공식 단지 자료로 앱 단지의 주소를 확정한다.
 *   node scripts/build-addresses.mjs reb=<csv>@<기준일> [seoul=<csv>@<기준일>] [bupyeong=<csv>@<기준일>] [seohae=<csv>@<기준일>]
 *
 * reb      한국부동산원 공동주택 단지 식별정보_기본정보  https://www.data.go.kr/data/15106861/fileData.do
 * seoul    서울시 공동주택 아파트 정보(좌표 있음)        https://data.seoul.go.kr/dataList/OA-15818/S/1/datasetView.do
 * bupyeong 인천 부평구 아파트 현황                       https://www.data.go.kr/data/3078697/fileData.do
 * seohae   인천 서해구 공동주택(APT)                     https://www.data.go.kr/data/3078100/fileData.do
 * 모두 무료, 이용허락범위 제한 없음. 경기도 공동주택 현황(15061512)은 변경금지(제4유형)라 쓰지 않는다.
 * 주소 규칙: 시군구·법정동이 같고, 공식 이름 3종 중 하나와 정확히 같으며, 그 지번이 하나뿐이고,
 *       거래 자료의 건축년도가 사용승인년도와 같을 때만 주소를 준다. 나머지는 이유만 남긴다.
 * 좌표 규칙(서울): 도로명·법정동·준공년도가 모두 같고, 적힌 지번이 있으면 그것도 같고, 좌표가 하나뿐이며,
 *       다른 도로명과 좌표를 나눠 쓰지 않고, 해당 구 경계 안일 때만 좌표를 준다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { FLAGSHIP_COMPLEXES } from '../src/complexes.ts';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^(reb|seoul|bupyeong|seohae)=(.+)@(\d{4}-\d\d-\d\d)$/);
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
  const m = fixCity(address).match(/^(.+?)\s+((?:산\s*)?\d+(?:-\d+)?)$/);
  if (!m) return null;
  const words = m[1].split(/\s+/);
  let i = 1;
  while (i < words.length - 1 && i < 3 && /[시군구]$/.test(words[i])) i++;
  return { region: words.slice(0, i).join(' '), dong: words.slice(i).join(''), lot: m[2].replace(/산\s*/, '산') };
}
/** 표기 차이(띄어쓰기·기호·로마자 전각·끝의 '아파트')만 없앤다. 차수·단지·괄호 안 말은 그대로 둔다. */
const norm = (s) => {
  const n = s.normalize('NFKC').toLowerCase().replace(/이편한세상/g, 'e편한세상').replace(/[^0-9a-z가-힣]/g, '');
  return n.replace(/아파트$/, '') || n;
};

function decode(path) {
  const bytes = readFileSync(path);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}
function readTable(path, needed) {
  const [h, ...rows] = parseCsv(decode(path));
  for (const n of needed) if (!h.includes(n)) throw new Error(`${path}: 열이 없습니다: ${n}`);
  return rows.map((r) => Object.fromEntries(needed.map((n) => [n, r[h.indexOf(n)] ?? ''])));
}
const [head, ...body] = parseCsv(decode(file));
const col = Object.fromEntries(head.map((h, i) => [h, i]));
for (const need of ['필지고유번호', '주소', '단지명_공시가격', '단지명_건축물대장', '단지명_도로명주소', '단지종류', '사용승인일', '도로명주소'])
  if (!(need in col)) throw new Error(`열이 없습니다: ${need}`);

const byDong = new Map();
let approvedThrough = '';
for (const r of body) {
  if (r[col['단지종류']] !== '1') continue; // 아파트만
  const at = splitAddress(r[col['주소']] ?? '');
  if (!at) continue;
  // 필지고유번호는 부번이 늘 0000 이라 고유 필지 판정에 쓸 수 없다. 본번이 주소와 어긋나는 행만 거른다.
  if (Number(r[col['필지고유번호']].slice(11, 15)) !== Number(at.lot.match(/\d+/)[0])) continue;
  const names = [r[col['단지명_공시가격']], r[col['단지명_건축물대장']], r[col['단지명_도로명주소']]];
  const approved = r[col['사용승인일']];
  if (approved > approvedThrough) approvedThrough = approved;
  const key = `${at.region}|${at.dong}`;
  if (!byDong.has(key)) byDong.set(key, []);
  byDong.get(key).push({ ...at, names, norms: names.map(norm), road: r[col['도로명주소']], year: Number(approved.slice(0, 4)) });
}

function match(region, dong, name, year) {
  const pool = byDong.get(`${region}|${dong}`) ?? [];
  const want = norm(name);
  const steps = [(r) => r.names[0] === name.trim(), (r) => want && r.norms[0] === want, (r) => want && r.norms.includes(want)];
  for (const [step, test] of steps.entries()) {
    const hits = pool.filter(test);
    if (!hits.length) continue;
    const lots = [...new Set(hits.map((h) => h.lot))];
    if (lots.length > 1) return { why: 'same-name', lots };
    if (!hits.some((h) => h.year === year)) return { why: 'year' };
    return { hit: hits[0], step };
  }
  return { why: 'not-listed' };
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
  seoul = readTable(args.seoul.file, ['k-아파트명', 'kapt도로명주소', '주소(시군구)', '주소(읍면동)', '나머지주소', 'k-사용검사일-사용승인일', '좌표X', '좌표Y'])
    .map((r) => ({
      name: r['k-아파트명'], region: `서울특별시 ${r['주소(시군구)']}`, dong: r['주소(읍면동)'], road: roadOf(r['kapt도로명주소']),
      lot: lotOf(r['나머지주소']), year: yearOf(r['k-사용검사일-사용승인일']), lng: Number(r['좌표X']), lat: Number(r['좌표Y']),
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
  return new Set(hits.map((r) => `${r.lng},${r.lat}`)).size === 1 ? [hits[0].lng, hits[0].lat] : null;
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

const apts = JSON.parse(readFileSync(new URL('sudogwon-apts.json', DATA), 'utf8')).rows;
const targets = [
  ...apts.map((r) => [r[1], r[2], r[0], r[5]]),
  ...FLAGSHIP_COMPLEXES.map((c) => [c.region, c.dong, c.name, c.builtYear]),
];
const regions = {};
const counts = { total: apts.length, confirmed: 0, withPoint: 0, fromLocal: 0, exactName: 0, sameName: 0, notListed: 0, year: 0 };
targets.forEach(([region, dong, name, year], i) => {
  const { hit: found, step, why, lots } = match(region, dong, name, year);
  const extra = why === 'not-listed' ? matchLocal(region, dong, name, year) : null;
  const hit = found ?? extra;
  const point = hit ? seoulPoint(region, dong, hit, year) : null;
  if (i < apts.length) {
    if (hit) { counts.confirmed++; if (step === 0) counts.exactName++; if (extra) counts.fromLocal++; if (point) counts.withPoint++; }
    else counts[{ 'same-name': 'sameName', 'not-listed': 'notListed', year: 'year' }[why]]++;
  }
  if (!hit && why !== 'same-name') return;
  const names = ((regions[region] ??= {})[dong] ??= {});
  if (!hit) { names[name] = lots.length; return; } // 같은 이름이 여러 곳이면 지번 개수
  // [지번, 도로명, 공식 단지명(앱 이름과 다를 때), 경도, 위도, 주소 출처(0 이 아닐 때)] — 뒤쪽 빈 칸은 뺀다
  const official = extra ? extra.name.trim() : hit.names[0] || hit.names[1] || hit.names[2];
  const row = [hit.lot, hit.road, official === name ? 0 : official, point?.[0] ?? 0, point?.[1] ?? 0, extra?.id ?? 0];
  while (row.length > 2 && !row.at(-1)) row.pop();
  names[name] = row;
});

writeFileSync(new URL('apt-addresses.json', DATA), JSON.stringify({
  license: '이용허락범위 제한 없음',
  sources, pointSource: seoulId, approvedThrough, counts, regions,
}));
console.log(counts, approvedThrough, '대표 단지', FLAGSHIP_COMPLEXES.filter((c) => Array.isArray(regions[c.region]?.[c.dong]?.[c.name])).map((c) => c.name).join());
