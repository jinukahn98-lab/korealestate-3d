import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'molit-'));
afterAll(() => rmSync(dir, { recursive: true }));
const REGION = '경기도 수원시 영통구', AT = `${REGION} 매탄동`;
const script = new URL('../../scripts/check-molit.mjs', import.meta.url).pathname;
const csv = (name: string, lines: string[][]) => {
  const f = join(dir, name);
  writeFileSync(f, execFileSync('iconv', ['-f', 'UTF-8', '-t', 'CP949'], { input: ['"□ 본 서비스는 참고용"', ...lines.map((l) => l.map((c) => `"${c}"`).join(','))].join('\r\n') }));
  return f;
};
// 2024-01 ~ 2026-12, 달마다 한 건
const months = Array.from({ length: 36 }, (_, i) => `${2024 + Math.floor(i / 12)}${String((i % 12) + 1).padStart(2, '0')}`);
const S = ['시군구', '본번', '부번', '단지명', '전용면적(㎡)', '계약년월', '계약일', '거래금액(만원)', '해제사유발생일', '층', '건축년도'];
const R = ['시군구', '본번', '부번', '단지명', '전월세구분', '전용면적(㎡)', '계약년월', '계약일', '보증금(만원)', '층', '건축년도'];
const sale = (m: string, won = '50,000', off = '-') => [AT, '0010', '0000', '가나', '59.9', m, '5', won, off, '3', '2000'];
const rent = (m: string) => [AT, '0010', '0000', '가나', '전세', '59.9', m, '5', '30,000', '3', '2000'];
const check = (sales: string[], rents: string[]) => { const p = spawnSync('node', [script, `sales=${sales}`, `rents=${rents}`, `regions=${REGION}`], { encoding: 'utf8' }); return { code: p.status, text: p.stdout + p.stderr }; };
const rents = csv('r.csv', [R, ...months.map(rent)]);

describe('사람이 받은 국토부 csv 검사', () => {
  it('기간·칸·지역이 맞으면 통과하고, 새것이라고 말하지 않는다', () => {
    const p = check([csv('a.csv', [S, ...months.map((m) => sale(m)), sale('202612', '51,000', '20261220')])], [rents]);
    expect(p.text).toContain('형식과 범위는 맞음'); expect(p.text).toContain('사람이 확인'); expect(p.text).toContain('"cancelled": 1'); expect(p.code).toBe(0);
  });
  it('겹치게 받은 두 파일은 알려 준다', () => {
    const p = check([csv('b1.csv', [S, ...months.slice(0, 13).map((m) => sale(m))]), csv('b2.csv', [S, ...months.slice(12).map((m) => sale(m))])], [rents]);
    expect(p.text).toContain('다른 파일과 똑같은 줄 1개'); expect(p.code).toBe(0);
  });
  it.each([
    ['2024-01 부터 아님', [S, ...months.slice(2).map((m) => sale(m))], '2024-01 부터 있어야'],
    ['가운데 달이 빠짐', [S, ...months.filter((m) => m !== '202507').map((m) => sale(m))], '2025-07 이 통째로'],
    ['금액을 못 읽음', [S, ...months.map((m) => sale(m)), sale('202612', '오만')], '읽을 수 없는 줄 1개'],
    ['필요한 칸이 없음', [S.filter((c) => c !== '층'), ...months.map((m) => sale(m).filter((_, i) => i !== 9))], '필요한 칸이 없음'],
    ['앱 자료보다 오래됨', [S, ...months.slice(0, 20).map((m) => sale(m))], '보다 오래됨'],
    ['다른 지역 파일', [S, ...months.map((m) => ['경기도 파주시 금촌동', ...sale(m).slice(1)])], '매매가 없음'],
  ])('%s 이면 막는다', (name, lines, why) => {
    const p = check([csv(`${name}.csv`, lines)], [rents]);
    expect(p.text).toContain(why); expect(p.code).toBe(1);
  });
  it('전월세 파일이 없으면 막는다', () => { expect(check([], [rents]).code).toBe(1); });
});
