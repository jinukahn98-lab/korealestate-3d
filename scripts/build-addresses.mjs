/**
 * 공식 단지 자료로 앱 단지의 주소를 확정한다.
 *   node scripts/build-addresses.mjs <한국부동산원_공동주택 단지 식별정보_기본정보.csv> <기준일 YYYY-MM-DD>
 *
 * 원본: https://www.data.go.kr/data/15106861/fileData.do (무료, 이용허락범위 제한 없음)
 * 규칙: 시군구·법정동이 같고, 공식 이름 3종 중 하나와 정확히 같으며, 그 지번이 하나뿐이고,
 *       거래 자료의 건축년도가 사용승인년도와 같을 때만 주소를 준다. 나머지는 이유만 남긴다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { FLAGSHIP_COMPLEXES } from '../src/complexes.ts';

const [file, baseDate] = process.argv.slice(2);
if (!file || !/^\d{4}-\d\d-\d\d$/.test(baseDate ?? '')) throw new Error('사용법: node scripts/build-addresses.mjs <csv> <YYYY-MM-DD>');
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

const [head, ...body] = parseCsv(new TextDecoder('euc-kr').decode(readFileSync(file)));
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

const apts = JSON.parse(readFileSync(new URL('sudogwon-apts.json', DATA), 'utf8')).rows;
const targets = [
  ...apts.map((r) => [r[1], r[2], r[0], r[5]]),
  ...FLAGSHIP_COMPLEXES.map((c) => [c.region, c.dong, c.name, c.builtYear]),
];
const regions = {};
const counts = { total: apts.length, confirmed: 0, exactName: 0, sameName: 0, notListed: 0, year: 0 };
targets.forEach(([region, dong, name, year], i) => {
  const { hit, step, why, lots } = match(region, dong, name, year);
  if (i < apts.length) {
    if (hit) { counts.confirmed++; if (!step) counts.exactName++; }
    else counts[{ 'same-name': 'sameName', 'not-listed': 'notListed', year: 'year' }[why]]++;
  }
  if (!hit && why !== 'same-name') return;
  const names = ((regions[region] ??= {})[dong] ??= {});
  // [지번, 도로명, 공식 단지명(앱 이름과 다를 때)] 또는 같은 이름이 여러 곳이면 지번 개수
  names[name] = hit ? [hit.lot, hit.road, ...(hit.names[0] === name ? [] : [hit.names[0] || hit.names[1] || hit.names[2]])] : lots.length;
});

writeFileSync(new URL('apt-addresses.json', DATA), JSON.stringify({
  source: '한국부동산원 공동주택 단지 식별정보_기본정보',
  url: 'https://www.data.go.kr/data/15106861/fileData.do',
  license: '이용허락범위 제한 없음',
  baseDate, approvedThrough, counts, regions,
}));
console.log(counts, approvedThrough, '대표 단지', FLAGSHIP_COMPLEXES.filter((c) => Array.isArray(regions[c.region]?.[c.dong]?.[c.name])).map((c) => c.name).join());
