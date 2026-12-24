/**
 * 지역 점수를 다시 계산하기 전에 입력을 검사한다. 점수는 계산하지 않는다.
 * 원자료의 개발사업 행을 사업 ID 로 합쳐 지역별 고유 사업을 내고, 재계산을 막는 이유를 지역마다 적는다.
 * 사용: node scripts/score-inputs.mjs asof=YYYY-MM-DD   (Node 23.6 이상. 결과는 data/score-inputs.json)
 */
import { DEVELOPMENT_FACTS } from '../src/developmentFacts.ts';
import { readArgs, readJson, writeJson } from './csv.mjs';
import { canonicalProjects, scoreInput } from './data-rules.mjs';

const { asof } = readArgs();
if (!asof) throw new Error('asof 가 필요함');
const snap = readJson(new URL('../public/data/snapshot.json', import.meta.url));
const ids = new Map(DEVELOPMENT_FACTS.map((f) => [f.rawName, f.id]));
const projects = canonicalProjects(snap.development, (name) => ids.get(name));
const regions = Object.fromEntries(snap.regions.map((r) => [r.region, scoreInput(r, projects.get(r.region) ?? [], snap.monthly[r.region], snap.miscoded?.[r.region], asof)]));
const rows = Object.values(regions);
const out = {
  asof, rawRows: snap.development.length, projects: new Set([...projects.values()].flat()).size,
  inflatedRegions: rows.filter((r) => r.counted > r.projects.length).length, ready: rows.filter((r) => !r.blocked.length).length, regions,
};
writeJson(new URL('../data/score-inputs.json', import.meta.url), out, 1);
console.log({ ...out, regions: rows.length });
