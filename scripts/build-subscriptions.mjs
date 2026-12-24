/**
 * 한국부동산원 청약홈 공식 파일 네 개로 public/data/subscriptions.json 을 만든다.
 * 사용: node scripts/build-subscriptions.mjs notices=<csv>@2025-11-28 types=<csv>@2025-11-28 results=<csv>@2026-10-22 remainders=<csv>@2026-08-18 from=2024
 * 잇는 열쇠는 주택관리번호 + 공고번호 + 주택형(+ 사전/사후 구분)이며, 이름으로 잇지 않는다.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const LICENSE = '이용허락범위 제한 없음';
const SETS = {
  notices: ['15101046', '한국부동산원 청약홈 APT 분양정보', ['주택관리번호', '공고번호', '주택명', '주택구분코드명', '주택상세구분코드명', '분양구분코드명', '공급지역명', '공급위치', '공급규모', '모집공고일', '청약접수시작일', '청약접수종료일', '당첨자발표일', '입주예정월']],
  types: ['15101047', '한국부동산원 청약홈 APT 주택형별 분양정보', ['주택관리번호', '공고번호', '주택형', '주택공급면적', '일반공급세대수', '특별공급세대수', '공급금액_분양최고금액']],
  results: ['15101048', '한국부동산원 청약홈 APT 경쟁률', ['주택관리번호', '공고번호', '주택형', '공급세대수', '순위', '거주코드', '접수건수', '경쟁률']],
  remainders: ['15128190', '한국부동산원 청약홈 APT 잔여세대 경쟁률', ['주택관리번호', '공고번호', '사전_사후구분', '주택형', '공급세대수', '접수건수', '경쟁률']],
};

export function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r, i) => {
    if (r.length !== head.length) throw new Error(`${i + 2}행의 칸 수가 다름`);
    return Object.fromEntries(head.map((h, k) => [h.trim(), r[k].trim()]));
  });
}

/** 빈칸은 null, 적힌 0 은 0. 숫자가 아니면 멈춘다. */
export function number(v) {
  if (v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`숫자가 아님: ${v}`);
  return n;
}

/** 경쟁률 표기를 접수·공급 세대수와 맞춰 본다. 맞지 않으면 쓰지 않고 멈춘다. */
export function checkRatio(supply, applied, text) {
  if (text === '' || supply == null || applied == null) return;
  if (text === '-') { if (supply !== 0) throw new Error('공급이 있는데 경쟁률이 -'); return; }
  const short = /^\(△([\d,]+)\)$/.exec(text);
  if (short) { if (Number(short[1].replace(/,/g, '')) !== supply - applied) throw new Error(`미달 수가 맞지 않음: ${text}`); return; }
  if (!supply || Math.abs(Number(text.replace(/,/g, '')) - applied / supply) > 0.011) throw new Error(`경쟁률이 맞지 않음: ${text}`);
}

/** 순위·거주지역 줄의 차례. 앞줄에서 남은 만큼 다음 줄이 채운다. */
export const LINES = ['1-01', '1-03', '1-02', '2-01', '2-03', '2-02'];

export function build({ notices, types, results, remainders }, dates, from) {
  const key = (r) => {
    if (!/^\d{10}$/.test(r['주택관리번호']) || !/^\d{10}$/.test(r['공고번호'])) throw new Error(`번호 형식이 다름: ${r['주택관리번호']}`);
    return `${r['주택관리번호']}|${r['공고번호']}`;
  };
  const recent = (r) => Number(r['주택관리번호'].slice(0, 4)) >= from;
  const seen = new Set();
  const unique = (k) => { if (seen.has(k)) throw new Error(`같은 열쇠가 두 번: ${k}`); seen.add(k); };

  const typesBy = new Map();
  for (const r of types) {
    unique(`형|${key(r)}|${r['주택형']}`);
    const list = typesBy.get(key(r)) ?? []; typesBy.set(key(r), list);
    list.push([r['주택형'], number(r['주택공급면적']), number(r['일반공급세대수']), number(r['특별공급세대수']), number(r['공급금액_분양최고금액'])]);
  }
  const known = new Set(notices.map(key));
  for (const k of typesBy.keys()) if (!known.has(k)) throw new Error(`공고가 없는 주택형: ${k}`);
  const outNotices = notices.filter(recent).map((r) => {
    unique(`공고|${key(r)}`);
    return [r['주택관리번호'], r['공고번호'], r['주택명'], r['주택구분코드명'], r['주택상세구분코드명'], r['분양구분코드명'], r['공급지역명'], r['공급위치'], number(r['공급규모']), r['모집공고일'], r['청약접수시작일'], r['청약접수종료일'], r['당첨자발표일'], r['입주예정월'], typesBy.get(key(r)) ?? []];
  }).sort((a, b) => b[9].localeCompare(a[9]) || b[0].localeCompare(a[0]));

  // 일반공급 결과: 주택형마다 순위·거주지역별 접수와 경쟁률을 그대로 둔다. 빈 경쟁률은 null.
  const byType = new Map();
  for (const r of results) {
    const line = `${r['순위']}-${r['거주코드']}`;
    if (!LINES.includes(line)) throw new Error(`모르는 순위·거주코드: ${line}`);
    unique(`결과|${key(r)}|${r['주택형']}|${line}`);
    if (!recent(r)) continue;
    const k = `${key(r)}|${r['주택형']}`, supply = number(r['공급세대수']);
    const t = byType.get(k) ?? [r['주택관리번호'], r['공고번호'], r['주택형'], supply, []];
    if (t[3] !== supply) throw new Error(`공급 세대수가 줄마다 다름: ${k}`);
    byType.set(k, t);
    t[4].push([line, number(r['접수건수']), r['경쟁률'] || null]);
  }
  const outResults = new Map();
  for (const [k, [h, p, type, supply, lines]] of byType) {
    lines.sort((a, b) => LINES.indexOf(a[0]) - LINES.indexOf(b[0]));
    if (lines.length !== 4 && lines.length !== 6) throw new Error(`순위 줄이 빠짐: ${k}`);
    // 모자란 채로 끝났으면 마지막 줄이 공급에서 접수를 뺀 미달 수여야 한다
    const applied = lines.reduce((n, l) => (n == null || l[1] == null ? null : n + l[1]), 0);
    const short = /^\(△([\d,]+)\)$/.exec(lines.at(-1)[2] ?? '');
    if (applied != null && supply != null && (applied < supply ? Number(short?.[1].replace(/,/g, '')) !== supply - applied : short)) throw new Error(`미달 수가 맞지 않음: ${k}`);
    const g = outResults.get(`${h}|${p}`) ?? [h, p, []];
    outResults.set(`${h}|${p}`, g);
    g[2].push([type, supply, lines]);
  }

  const groups = new Map();
  for (const r of remainders) {
    const state = r['사전_사후구분'];
    unique(`잔여|${key(r)}|${state}|${r['주택형']}`);
    const supply = number(r['공급세대수']), applied = number(r['접수건수']);
    checkRatio(supply, applied, r['경쟁률']);
    if (!recent(r)) continue;
    const g = groups.get(`${key(r)}|${state}`) ?? [r['주택관리번호'], r['공고번호'], state, []];
    groups.set(`${key(r)}|${state}`, g);
    g[3].push([r['주택형'], supply, applied, r['경쟁률'] || null]);
  }
  return {
    from,
    sources: Object.fromEntries(Object.entries(SETS).map(([k, [id, name]]) => [k, { id, name, date: dates[k], url: `https://www.data.go.kr/data/${id}/fileData.do`, license: LICENSE }])),
    notices: outNotices,
    results: [...outResults.values()].sort((a, b) => b[0].localeCompare(a[0])),
    remainders: [...groups.values()].sort((a, b) => b[0].localeCompare(a[0]) || a[2].localeCompare(b[2])),
  };
}

if (import.meta.main ?? process.argv[1]?.endsWith('build-subscriptions.mjs')) {
  const args = Object.fromEntries(process.argv.slice(2).map((a) => { const i = a.indexOf('='); return [a.slice(0, i), a.slice(i + 1)]; }));
  const data = {}, dates = {};
  for (const [k, [, , cols]] of Object.entries(SETS)) {
    const [path, date] = args[k].split('@');
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error(`${k}: 기준일이 필요함`);
    data[k] = parseCsv(execFileSync('iconv', ['-f', 'CP949', '-t', 'UTF-8', path], { encoding: 'utf8', maxBuffer: 1 << 28 }));
    const missing = cols.filter((c) => !(c in (data[k][0] ?? {})));
    if (missing.length) throw new Error(`${k}: 없는 칸 ${missing}`);
    dates[k] = date;
  }
  const out = build(data, dates, Number(args.from));
  writeFileSync(new URL('../public/data/subscriptions.json', import.meta.url), JSON.stringify(out));
  console.log({ 원본: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])), 공고: out.notices.length, 주택형: out.notices.reduce((n, x) => n + x[14].length, 0), 결과공고: out.results.length, 잔여공고: out.remainders.length });
}
