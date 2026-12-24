/**
 * 한국부동산원 부동산통계정보시스템(R-ONE)의 공개 통계표 네 개를 받는다. 인증키를 쓰지 않는다.
 * 이용약관 제10조: 저작자와 출처를 밝히면 자유롭게 이용할 수 있다. 한 달에 한 번, 표마다 두 번만 요청한다.
 * 사용: node scripts/fetch-reb.mjs <받을 폴더> from=2025-07 to=2026-11
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { readArgs } from './csv.mjs';

const HOST = 'https://www.reb.or.kr/r-one/portal/stat/';
const TABLES = { price: 'A_2024_00060', jeonse: 'A_2024_00064', rate: 'A_2024_00072', trades: 'A_2024_00554' };
const dir = process.argv[2], { from, to } = readArgs();
if (!dir || !from || !to) throw new Error('사용: node scripts/fetch-reb.mjs <폴더> from=YYYY-MM to=YYYY-MM');
const post = async (path, body) => {
  const r = await fetch(HOST + path, { method: 'POST', body: new URLSearchParams(body), signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
};
mkdirSync(dir, { recursive: true });
const [y0, m0] = from.split('-'), [y1, m1] = to.split('-');
for (const [key, id] of Object.entries(TABLES)) {
  const tree = (await post('statEasyItmJson.do', { statblId: id })).data;
  const pick = (tag) => tree.filter((t) => t.itmTag === tag).map((t) => t.datano).join(',');
  const { DATA } = await post('sttsDataPreviewList.do', {
    statblId: id, dtacycleCd: 'MM', wrttimeType: 'B', wrttimeStartYear: y0, wrttimeStartQt: m0, wrttimeEndYear: y1, wrttimeEndQt: m1, wrttimeOrder: 'A',
    wrttimeMinYear: '2006', wrttimeMaxYear: y1, wrttimeMinQt: '01', wrttimeMaxQt: '12', optDivVal: '00', viewLocOpt: 'B', optST: 'H', optSC: 'L', optSI: 'H',
    dtadvsVal: 'OD', chkItms: pick('I'), chkClss: pick('C'), hasClsAllChk: 'Y', hasItmAllChk: 'Y', hasGrpAllChk: 'Y', callTag: 'F', callSheet: 'IB8',
  });
  if (!Array.isArray(DATA) || !DATA.some((r) => `COL_${y0}${m0}100001OD` in r)) throw new Error(`${id}: 값이 없음`);
  writeFileSync(`${dir}/${key}.json`, JSON.stringify({ id, url: `${HOST}easyStatPage/${id}.do`, from, to, rows: DATA }));
  console.log(key, id, `${DATA.length}행`);
}
