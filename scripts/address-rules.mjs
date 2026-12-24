/**
 * 앱 단지(이름·동·건축년도)를 공식 단지 하나에 잇는 규칙. 자료를 읽는 일은 build-addresses.mjs 가 한다.
 * 확정하지 못하면 이유만 돌려준다. 가장 비슷한 것을 고르지 않는다.
 *
 * 공식 행: { id, lot, road, names[], year, buildings, households }  (lot 이 '' 이면 지번이 임시라 도로명만 있음)
 */
const wide = (s) => s.normalize('NFKC').toLowerCase().replace(/이편한세상/g, 'e편한세상');

/** 표기 차이(띄어쓰기·기호·로마자 전각·끝의 '아파트')만 없앤다. 차수·단지·괄호 안 말은 그대로 둔다. */
export const norm = (s) => {
  const n = wide(s).replace(/[^0-9a-z가-힣]/g, '');
  return n.replace(/아파트$/, '') || n;
};
/** 로마자 병기를 뺀 이름: 골든센트로(GOLDENCENTRO) → 골든센트로 */
const plain = (s) => norm(s.normalize('NFKC').replace(/\([A-Za-z\s.&-]+\)/g, ''));

/** 순서와 '단지·차·동·마을·아파트' 표기를 뺀 낱말: 옥빛마을(주공)15 = 옥빛마을15단지(주공) */
export function words(s) {
  const t = wide(s).replace(/\([a-z\s.]+\)/g, '').replace(/아파트/g, '').match(/\d+(?:-\d+)*|[a-z]+|[가-힣]+/g) ?? [];
  return t.map((x) => x.replace(/마을$/, '').replace(/^(단지|차)/, '')).filter((x) => x && x !== '동').sort();
}
const units = (s) => [...new Set([...wide(s).matchAll(/\d+\s*(단지|차)/g)].map((m) => m[1]))].sort().join();
const sameWords = (a, b) => {
  const [x, y] = [words(a), words(b)];
  return x.length > 0 && x.join('|') === y.join('|') && (!units(a) || !units(b) || units(a) === units(b));
};
/** 거래 이름에 적힌 지번: 현대(124-1) → 124-1, (1546-0) → 1546 */
const writtenLot = (s) => { const m = s.match(/\((\d+)-(\d+)\)/); return m ? m[1] + (m[2] === '0' ? '' : `-${m[2]}`) : null; };
const village = (s) => wide(s).match(/([가-힣]{2,}?)마을/)?.[1];
const villageNo = (s) => { const m = wide(s).match(/(\d+)\s*단지|마을\s*\(?(\d+)|\)\s*(\d+)/); return m && (m[1] ?? m[2] ?? m[3]); };
/** 같은 마을이고 한쪽 이름의 낱말이 다른 쪽에 모두 들어 있다. */
const sameVillage = (a, b) => {
  const v = village(a), [x, y] = [words(a), words(b)];
  return !!v && x.includes(v) && y.includes(v) && x.filter((w) => y.includes(w)).length > 1
    && (x.every((w) => y.includes(w)) || y.every((w) => x.includes(w)));
};

const uniq = (a) => [...new Set(a)];
const place = (r) => r.lot || r.road;
const anyName = (r, f) => r.names.some((n) => n && f(n));
const sum = (rows, k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);

/**
 * 어느 공식 단지인지 정한다. 도로명이 다른 단지와 겹치면 그 도로명은 근거로 쓰지 않는다.
 * @param app { name, year }
 * @param at 같은 법정동의 자료
 *   pool 공식 행 / own 같은 이름 거래의 { lot, year }[] / traded 거래가 있는 지번 Set(거래 자료가 없는 곳은 null)
 *   complexes 단지코드별 { id, name, year, road, buildings, households, lng, lat } / city 시청 행 { name, lot, year }
 *   aliases { name, year, id } / former 옛 이름 { id, from, to } (한국부동산원 단지명 이력)
 * @param approvedYear 공식 자료에 실린 마지막 승인연도
 */
export function decide(app, at, approvedYear) {
  const found = find(app, at, approvedYear);
  const { rule, row } = found;
  const shared = row?.road && at.pool.some((r) => r.id !== row.id && r.road === row.road && (!row.lot || r.lot !== row.lot));
  if (!shared) return found;
  if (!row.lot) return { why: 'not-listed' };
  return ['exact', 'name', 'complex'].includes(rule) ? found : { ...found, row: { ...row, road: '' } };
}

function find(app, { pool, own = [], traded = null, complexes = [], city = [], aliases = [], former = [] }, approvedYear) {
  const { name, year } = app;
  const want = norm(name);
  const yes = (rule, row, more) => ({ rule, row, ...more });
  const ownLots = uniq(own.map((t) => t.lot));

  // 공식 이력에서 예전에 이 이름을 쓴 단지
  const was = former.filter((f) => want && norm(f.from) === want && pool.some((r) => r.id === f.id));

  // 1. 이름이 같은 공식 단지
  for (const [step, test] of [(r) => r.names[0] === name.trim(), (r) => want && norm(r.names[0]) === want, (r) => want && anyName(r, (n) => norm(n) === want)].entries()) {
    const hits = pool.filter(test);
    if (!hits.length) continue;
    // 건축물대장·도로명주소 이름만 같은데, 정작 이 이름을 쓰던 단지는 다른 곳이면 여기서 정하지 않는다.
    if (step === 2 && was.length && !was.some((f) => hits.some((h) => h.id === f.id))) break;
    const places = uniq(hits.map(place));
    if (places.length === 1) {
      // 이름이 같은 옆 단지가 같은 주소를 쓰면, 이력에 그 이름이 적힌 쪽이 맞다.
      const same = hits.filter((h) => h.year === year);
      const best = same.filter((h) => h.names[0] === name.trim() || was.some((f) => f.id === h.id));
      const row = best[0] ?? same[0];
      // 이름·연도·주소가 모두 같은 공식 행이 여럿이면 주소는 맞아도 식별번호는 정하지 못한다.
      const twins = best.length ? best : same, ids = uniq(twins.map((h) => h.id)).length;
      // 도로명까지 다르면 서로 다른 단지다. 어느 쪽인지 가릴 자료가 없으므로 고르지 않는다(공덕SK리더스뷰 1·2단지).
      if (ids > 1 && uniq(twins.map((h) => h.road.replace(/\s+/g, ''))).length > 1) return { why: 'same-name', count: ids };
      return row ? yes(step ? 'name' : 'exact', row, ids > 1 ? { idUnclear: true } : {}) : { why: 'year' };
    }
    // 여러 필지에 걸친 한 단지: 단지코드가 하나이고 동수·세대수가 후보의 합과 같다
    const ids = [...new Map(hits.map((h) => [h.id, h])).values()];
    const one = complexes.filter((c) => c.year === year && norm(c.name) === want);
    if (one.length === 1 && ids.every((h) => h.year === year) && one[0].households > 0
      && sum(ids, 'households') === one[0].households && sum(ids, 'buildings') === one[0].buildings)
      return yes('complex', { ...ids[0], road: one[0].road }, { complex: one[0], parcels: places, ids: ids.map((h) => h.id) });
    // 앱의 한 행은 이름·동으로 묶인 거래라, 거래가 여러 단지에 걸쳤으면 연도가 맞아도 한 곳이라고 할 수 없다.
    const here = ownLots.filter((l) => places.includes(l));
    const at = (lot) => hits.find((h) => h.lot === lot && h.year === year);
    const unclear = (lot) => (uniq(hits.filter((h) => h.lot === lot && h.year === year).map((h) => h.id)).length > 1 ? { idUnclear: true } : {});
    if (here.length === 1 && ownLots.length === 1 && at(here[0])) return yes('trades', at(here[0]), unclear(here[0]));
    // 거래에는 사업 전 지번이 적힌 경우: 후보 중 거래가 있는 단지가 하나뿐일 때만
    if (ownLots.length && traded && !ownLots.some((l) => pool.some((r) => r.lot === l))) {
      const active = places.filter((l) => traded.has(l));
      if (active.length === 1 && at(active[0])) return yes('trades', at(active[0]), unclear(active[0]));
    }
    return { why: 'same-name', count: places.length, mixed: here.length > 1 };
  }

  // 근거를 적어 둔 별칭. 식별번호·동·연도가 공식 자료와 맞을 때만
  const alias = aliases.find((a) => a.name === name && a.year === year);
  const known = alias && pool.find((r) => r.id === alias.id && r.year === year);
  if (known) return yes('alias', known);

  // 2. 같은 이름 거래에 적힌 지번이 하나뿐
  if (ownLots.length) {
    if (ownLots.length > 1 || own.some((t) => t.year && t.year !== year) || !own.some((t) => t.year === year)) return { why: 'not-listed' };
    const at = pool.filter((r) => r.lot === ownLots[0]);
    if (at.length) return uniq(at.map((r) => r.id)).length === 1 && at[0].year === year ? yes(was.some((f) => f.id === at[0].id) ? 'renamed' : 'trade-lot', at[0]) : { why: 'not-listed' };
    // 공식 자료가 나온 뒤에 지어진 단지
    return year > approvedYear && own.length > 1
      ? yes('new', { id: '', lot: ownLots[0], road: '', names: [name], year }) : { why: 'not-listed' };
  }

  const cityLots = (f) => uniq(city.filter((c) => f(c.name)).map((c) => c.lot));
  const villageLots = cityLots((n) => norm(n) === want || sameWords(name, n) || sameVillage(name, n));

  // 3. 공식 이력에 적힌 옛 이름. 같은 단지고유번호의 이름이 바뀐 것이라 가장 확실하다.
  //    그 이름을 쓰던 단지가 하나이고 연도가 같고, 시청 자료와 어긋나지 않아야 한다.
  if (was.length) {
    const row = pool.find((r) => r.id === was[0].id);
    // '주공4' → '주공3,4' 처럼 다른 단지와 합쳐진 이름이면 지금 주소가 옛 단지의 것인지 알 수 없다.
    const merged = was.some((f) => /[0-9가-힣],[0-9가-힣]/.test(f.to) && !f.from.includes(','));
    const wrote = writtenLot(name);
    const clash = (wrote && wrote !== row.lot) || (villageLots.length > 0 && (villageLots.length > 1 || villageLots[0] !== row.lot));
    return uniq(was.map((f) => f.id)).length === 1 && row.year === year && !merged && !clash ? yes('renamed', row) : { why: 'not-listed' };
  }

  // 4. 표기만 다른 이름. 단지가 하나이고 연도가 같고, 시청 자료와 어긋나지 않아야 한다.
  const no = villageNo(name);
  for (const [rule, test, needsCity] of [
    ['gloss', (r) => plain(name) && anyName(r, (n) => plain(n) === plain(name))],
    ['order', (r) => anyName(r, (n) => sameWords(name, n))],
    ['written-lot', (r) => r.lot && r.lot === writtenLot(name)],
    ['village-no', (r) => no && village(name) && anyName(r, (n) => village(n) === village(name) && villageNo(n) === no)],
    // 단지 번호가 없는 마을 이름은 공식 자료에 빠진 형제 단지가 있을 수 있어 시청 자료도 같은 곳이어야 한다.
    ['village', (r) => anyName(r, (n) => sameVillage(name, n)), true],
  ]) {
    const hits = pool.filter(test);
    if (!hits.length) continue;
    const [row] = hits;
    if (uniq(hits.map((h) => h.id)).length > 1 || row.year !== year) break;
    if (rule === 'village-no' && !anyName(row, (n) => sameVillage(name, n))) break;
    if (villageLots.length ? villageLots.length > 1 || villageLots[0] !== row.lot : needsCity) break;
    return yes(rule, row);
  }

  // 5. 시청 자료에 같은 이름이 한 지번으로 있다. 연도가 없으면 공식 자료의 그 지번 연도로 확인한다.
  for (const test of [(n) => norm(n) === want, (n) => sameWords(name, n), (n) => no && village(name) && village(n) === village(name) && villageNo(n) === no && sameVillage(name, n)]) {
    const hits = city.filter((c) => test(c.name));
    if (!hits.length) continue;
    const at = pool.filter((r) => r.lot === hits[0].lot);
    const dated = hits.every((c) => c.year === year)
      || (hits.every((c) => !c.year) && uniq(at.map((r) => r.id)).length === 1 && at[0].year === year);
    if (uniq(hits.map((c) => c.lot)).length === 1 && dated) return yes('city', hits[0]);
    break;
  }

  return { why: 'not-listed' };
}
