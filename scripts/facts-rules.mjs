/** 단지 줄마다 공식 단지 하나로 이어졌는지 가른다. 하나라도 애매하면 싣지 않는다. */
export function eligibleIds(rows) {
  const counts = { total: rows.length, matched: 0, shared: 0, unresolved: 0, noIdentity: 0 }, single = new Map(), withheld = [];
  for (const r of rows) {
    if (!Array.isArray(r.entry)) { counts.unresolved++; continue; }
    if (r.entry[8]) { counts.shared++; continue; }
    const ids = [r.entry[9] ?? 0].flat().filter(Boolean).map(String);
    if (ids.length === 1) single.set(ids[0], [...(single.get(ids[0]) ?? []), r]);
    else withheld.push([r, ids.length ? `번호 ${ids.length}개에 나뉨` : '번호 없음']);
  }
  const ids = new Map();
  for (const [id, list] of single) {
    if (list.length === 1) ids.set(id, list[0]);
    else for (const r of list) withheld.push([r, `번호 ${id} 를 ${list.length}줄이 함께 씀`]);
  }
  counts.matched = ids.size; counts.noIdentity = withheld.length;
  if (counts.matched + counts.shared + counts.unresolved + counts.noIdentity !== counts.total) throw new Error('줄 수가 맞지 않음');
  return { ids, counts, withheld: withheld.map(([r, why]) => [r.region, r.dong, r.name, why]) };
}

const whole = (v) => { if (!/^[1-9]\d*$/.test(v)) throw new Error(`양의 정수가 아님 ${v}`); return Number(v); };
/** [동수, 세대수, 승인일(YYYYMMDD), 따로 등록된 번호 수, 그 세대수]. 뒤의 둘은 있을 때만 */
export function factOf(r, year, apart = []) {
  const d = r.사용승인일;
  if (!/^\d{4}-\d\d-\d\d$/.test(d) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) throw new Error(`날짜가 아님 ${d}`);
  if (Number(d.slice(0, 4)) !== year) throw new Error(`승인 연도가 거래의 건축년도와 다름 ${r.단지고유번호} ${d} ${year}`);
  if (r.단지종류 !== '1') throw new Error(`아파트가 아님 ${r.단지고유번호}`);
  return [whole(r.동수), whole(r.세대수), Number(d.replaceAll('-', '')), ...(apart.length ? [apart.length, apart.reduce((s, x) => s + whole(x.세대수), 0)] : [])];
}
