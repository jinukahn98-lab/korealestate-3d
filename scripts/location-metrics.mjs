/**
 * 앱 단지 줄과 주소록을 견주어 위치 근거를 센다. 화면·README·시험이 모두 이 계산을 쓴다.
 * 주소가 확인됐다고 그 점이 한 단지의 위치인 것은 아니다. 네 가지를 따로 센다.
 *   address 공식 주소가 확인됨 = individual + shared
 *   shared 지번·도로명을 다른 단지와 함께 씀 = campus(공동 단지 근거 있음) + indistinct(구분 불가). campusPoint 는 그중 대표 지점의 공식 좌표가 있는 곳
 *   individual 주소를 혼자 쓰는 개별 위치 후보. officialPoint 만 공식 좌표가 있고, 나머지(lookup)는 고를 때 주소로 찾아 봐야 안다
 *   unresolved 한 곳으로 정해지지 않음 = sameName + mixed + notListed
 */
export function locationKind(entry, shared = []) {
  if (entry === undefined) return 'notListed';
  if (typeof entry === 'number') return entry < 0 ? 'mixed' : 'sameName';
  const point = Boolean(entry[3] && entry[4]);
  if (entry[8]) return shared[entry[8] - 1]?.campus ? (point ? 'campusPoint' : 'campusLookup') : 'indistinct';
  return point ? 'officialPoint' : 'lookup';
}
export function locationMetrics(rows, book) {
  const n = { officialPoint: 0, lookup: 0, campusPoint: 0, campusLookup: 0, indistinct: 0, sameName: 0, mixed: 0, notListed: 0 };
  for (const r of rows) n[locationKind(book.regions[r[1]]?.[r[2]]?.[r[0]], book.shared)]++;
  const campus = n.campusPoint + n.campusLookup, shared = campus + n.indistinct, individual = n.officialPoint + n.lookup, unresolved = n.sameName + n.mixed + n.notListed;
  return { total: rows.length, address: individual + shared, individual, officialPoint: n.officialPoint, lookup: n.lookup, shared, campus, campusPoint: n.campusPoint, indistinct: n.indistinct, unresolved, sameName: n.sameName, mixed: n.mixed, notListed: n.notListed };
}
