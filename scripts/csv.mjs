import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

export const readArgs = () => Object.fromEntries(process.argv.slice(2).map((a) => { const i = a.indexOf('='); return i < 0 ? [a, '1'] : [a.slice(0, i), a.slice(i + 1)]; }));

/** 따옴표가 있는 칸과 없는 칸이 섞인 한 줄을 나눈다. */
const split = (line) => Array.from(line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g), (m) => (m[1] ?? m[2]).replace(/""/g, '"').trim());

/**
 * CP949 파일을 한 줄씩 읽는다. aliases 는 { 칸 이름: [다르게 적힌 이름] }.
 * crlfDelay: 읽기가 늦어지면 \r 과 \n 이 따로 와 빈 줄이 하나 더 생기는 것을 막는다.
 * 국토부 파일은 칸 이름 앞에 안내문이 있어, 필요한 칸이 모두 있는 첫 줄을 칸 이름으로 본다.
 */
export async function eachRow(file, cols, use, aliases = {}) {
  const p = spawn('iconv', ['-f', 'CP949', '-t', 'UTF-8', file]);
  const done = new Promise((ok, no) => p.on('close', (c) => (c ? no(new Error(`${file}: 글자 변환 실패`)) : ok())));
  let head = null, at = [], n = 0;
  for await (const line of createInterface({ input: p.stdout, crlfDelay: Infinity })) {
    const cells = split(line.replace(/\r$/, ''));
    if (!head) {
      const find = (c) => cells.findIndex((x) => x === c || aliases[c]?.includes(x));
      if (cols.every((c) => find(c) >= 0)) { head = cells; at = cols.map((c) => [c, find(c)]); }
      else if (++n > 40) break;
      continue;
    }
    if (cells.length !== head.length) throw new Error(`${file}: 칸 수가 다른 줄 ${line.slice(0, 80)}`);
    use(Object.fromEntries(at.map(([c, i]) => [c, cells[i]])));
  }
  if (!head) { p.kill(); throw new Error(`${file}: 필요한 칸이 없음 (${cols})`); }
  await done;
}

export async function sha256(file) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}

export const readJson = (url) => JSON.parse(readFileSync(url, 'utf8'));

/** 다 쓴 뒤에 이름을 바꾼다. 도중에 실패하면 앞 파일이 그대로 남는다. */
export function writeJson(url, data, space) {
  const path = url instanceof URL ? url.pathname : url;
  writeFileSync(`${path}.tmp`, JSON.stringify(data, null, space) + (space ? '\n' : ''));
  renameSync(`${path}.tmp`, path);
}
