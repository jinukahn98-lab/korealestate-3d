/** 시험용 지도 조각. 실제 타일의 분류 조합을 그대로 쓰되 이름과 자리는 지어낸 것이다. */
import { fromGeojsonVt } from '@maplibre/vt-pbf';

const SITES = [['가', 37.497418, 127.065327], ['나', 37.486497, 127.098008]];
// [이름, class, subclass, 동쪽 m, 북쪽 m]
const MIX = [
  ['마트1', 'grocery', 'supermarket', 120, 60], ['마트2', 'grocery', 'supermarket', -200, 90], ['마트3', 'grocery', 'supermarket', 60, -260], ['', 'grocery', 'supermarket', 20, 30],
  ['편의점1', 'shop', 'convenience', 40, 50], ['편의점2', 'shop', 'convenience', -60, 40], ['백화점1', 'grocery', 'department_store', 180, -90], ['상가1', 'shop', 'mall', -90, -60], ['시장1', 'shop', 'marketplace', 250, 120],
  ['마트약국', 'pharmacy', 'pharmacy', -40, -90], ['병원1', 'hospital', 'hospital', 150, 180], ['의원1', 'doctors', 'doctors', -150, 60], ['가람중학교', 'school', 'school', 200, 30], ['나래고등학교', 'school', 'school', -230, -120],
  ['한샘', 'railway', 'subway', -20, 220], ['한샘역', 'railway', 'station', -10, 215], ['푸른공원', 'park', 'park', 90, 230], ['작은도서관', 'library', 'library', -110, 200],
  ['이마트 앞', 'bus', 'bus_stop', 30, -40], ['동네마트', 'gift', 'gift', 70, 20], ['정육마트', 'butcher', 'butcher', -70, 90], ['국밥집', 'restaurant', 'restaurant', 100, -30],
];
export const MARTS = (site) => ['마트1', '마트2', '마트3'].map((n) => `${site}${n}`);
const N = 2 ** 14, TX = (lng) => ((lng + 180) / 360) * N, TY = (lat) => { const r = (lat * Math.PI) / 180; return ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * N; };
const make = (MIX) => SITES.flatMap(([site, lat, lng], s) => MIX.map(([name, cls, subclass, e, n], i) => ({ id: (s + 1) * 1000 + i, x: TX(lng + e / (111320 * Math.cos((lat * Math.PI) / 180))), y: TY(lat + n / 111320), tags: { ...(name ? { name: site + name, 'name:ko': site + name } : {}), class: cls, subclass, rank: 1 + i } })));

export const POI_TILE = /tiles\.openfreemap\.org\/planet\/.*\/14\/(\d+)\/(\d+)\.pbf/;
const ALL = make(MIX);
/** 마트가 아홉 곳인 둘레 */
const NINE = make([...MIX, ...[4, 5, 6, 7, 8, 9].map((k) => [`마트${k}`, 'grocery', 'supermarket', 40 * k, 300 + 10 * k])]);
export function poiTile(url, nine = false) {
  const [, x, y] = url.match(POI_TILE).map(Number);
  const features = (nine ? NINE : ALL).filter((p) => Math.floor(p.x) === x && Math.floor(p.y) === y).map((p) => ({ id: p.id, type: 1, geometry: [[Math.round((p.x - x) * 4096), Math.round((p.y - y) * 4096)]], tags: p.tags }));
  return Buffer.from(fromGeojsonVt({ poi: { features } }, { version: 2, extent: 4096 }));
}
