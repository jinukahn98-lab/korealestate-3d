/**
 * 지번과 도로명이 모두 같은 공식 단지가 둘 이상일 때, 그 주소로 무엇까지 말할 수 있는지 정한다.
 * 주소를 좌표로 바꾸면 모두 같은 점이 나오므로, 단지마다 다른 공식 좌표가 없으면 그 단지의 위치라고 하지 않는다.
 *
 * 공식 행: { id, lot, road, names[공시가격, 건축물대장, 도로명주소], households }
 */
const tight = (s) => s.replace(/\s+/g, '');
const sum = (rows) => rows.reduce((s, r) => s + (Number(r.households) || 0), 0);
const one = (rows) => (rows.length === 1 ? rows[0] : null);

/** 같은 단지의 임대분만 따로 적은 행: 상록 ↔ 상록임대, 마포그랑자이(1단지) ↔ 마포그랑자이(1단지,임대) */
const base = (s) => tight(s).replace(/\([^)]*\)/g, '').replace(/임대/g, '');
export const rentalTwin = (own, other) => /임대/.test(other.names[0]) !== /임대/.test(own.names[0]) && base(own.names[0]) !== '' && base(own.names[0]) === base(other.names[0]);

/** 이 주소를 함께 쓰는 다른 단지들(임대분만 나눈 행은 뺀다) */
export const siblings = (own, pool) => (own.lot && own.road
  ? pool.filter((r) => r.id !== own.id && r.lot === own.lot && tight(r.road) === tight(own.road) && !rentalTwin(own, r)) : []);

/**
 * 단지마다 따로 적힌 공식 좌표. 도로명·세대수가 이 단지와만 맞고 승인연도도 같아야 하며,
 * 다른 행과 좌표를 나눠 쓰지 않아야 한다. 연도가 비었거나 다르면 받지 않는다(예외 없음).
 */
export function ownPoint(own, others, listed) {
  const hit = one(listed.filter((r) => r.households > 0 && r.households === own.households));
  if (!hit?.usable || !own.road || tight(hit.road) !== tight(own.road) || !own.year || hit.year !== own.year) return null;
  if (others.some((r) => r.households === own.households)) return null;
  return listed.some((r) => r !== hit && r.lng === hit.lng && r.lat === hit.lat) ? null : hit;
}

/**
 * 공식 자료가 이 주소의 단지들을 한 단지로 묶어 적었는가. 근거가 없거나 서로 어긋나면 null.
 * @param at { all 이 주소의 모든 공식 행, dong 같은 동의 공식 행, listed 서울시 행(같은 도로명), city 시청 행(같은 지번) }
 * @returns { by: 'list' | 'city' | 'ledger', name, row? }
 */
export function campus({ all, dong, listed = [], city = [] }) {
  const total = sum(all);
  // 1. 공공 목록에 이 주소의 단지가 하나이고, 세대수가 모두를 담는다. 여럿이면 합과 똑같은 행이 있을 때만.
  for (const [by, rows] of [['list', listed], ['city', city]]) {
    if (!rows.length) continue;
    const row = one(rows) ? (rows[0].households >= total ? rows[0] : null) : one(rows.filter((r) => r.households === total));
    if (row) return { by, name: row.name, row };
    if (rows.length > 1) return null; // 따로 관리하는 단지로 적혀 있다
  }
  // 2. 건축물대장 이름이 모두 같고, 같은 동의 다른 지번에는 없는 이름이다.
  const name = all[0].names[1]?.trim() ?? '';
  if (!name || /복지관|\d동/.test(name) || all.some((r) => r.names[1].trim() !== name)) return null;
  return dong.some((r) => r.lot !== all[0].lot && r.names[1].trim() === name) ? null : { by: 'ledger', name };
}
