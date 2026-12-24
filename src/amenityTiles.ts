import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { distanceMeters } from './geoAnalysis';

/**
 * 단지 주변 시설(POI)을 지도 화면과 무관하게 직접 읽는다.
 * 화면에 떠 있는 타일만 세면 카메라 위치·로딩 정도에 따라 점수가 달라지므로,
 * 좌표 반경을 덮는 z14 타일을 모두 받은 뒤에만 결과를 돌려준다.
 */
export interface PoiFeature {
  lng: number;
  lat: number;
  distanceM: number;
  props: Record<string, unknown>;
}

type TilePoi = Omit<PoiFeature, 'distanceM'>;

const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const POI_ZOOM = 14;
const TIMEOUT_MS = 12000;
const MAX_CACHED_TILES = 120;

let templatePromise: Promise<string> | null = null;
const tileCache = new Map<string, Promise<TilePoi[]>>();

/** 통신이 끊기거나 늦으면 한 번만 더 받는다. 서버가 거절한 요청(4xx)은 다시 보내지 않는다. */
export async function fetchBytes(url: string, retry = true): Promise<ArrayBuffer> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) {
      if (res.status < 500) retry = false;
      throw new Error(`${res.status} ${url}`);
    }
    return await res.arrayBuffer();
  } catch (err) {
    if (!retry) throw err;
    return fetchBytes(url, false);
  }
}

function tileTemplate(): Promise<string> {
  templatePromise ??= fetchBytes(TILEJSON_URL)
    .then((buf) => {
      const tpl = (JSON.parse(new TextDecoder().decode(buf)) as { tiles?: string[] }).tiles?.[0];
      if (!tpl) throw new Error('타일 주소를 찾지 못했습니다.');
      return tpl;
    })
    .catch((err) => {
      templatePromise = null; // 실패는 기억하지 않고 다음에 다시 시도한다.
      throw err;
    });
  return templatePromise;
}

async function readTile(x: number, y: number): Promise<TilePoi[]> {
  const url = (await tileTemplate())
    .replace('{z}', String(POI_ZOOM))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
  const buf = await fetchBytes(url);
  if (!buf.byteLength) return [];
  const layer = new VectorTile(new Pbf(buf)).layers.poi;
  const out: TilePoi[] = [];
  for (let i = 0; layer && i < layer.length; i++) {
    const { geometry, properties } = layer.feature(i).toGeoJSON(x, y, POI_ZOOM);
    if (geometry.type !== 'Point') continue;
    out.push({ lng: geometry.coordinates[0], lat: geometry.coordinates[1], props: properties ?? {} });
  }
  return out;
}

function loadTile(x: number, y: number): Promise<TilePoi[]> {
  const key = `${x}/${y}`;
  const cached = tileCache.get(key);
  if (cached) return cached;
  const pending = readTile(x, y).catch((err) => {
    tileCache.delete(key);
    throw err;
  });
  tileCache.set(key, pending);
  if (tileCache.size > MAX_CACHED_TILES) tileCache.delete(tileCache.keys().next().value!);
  return pending;
}

function tileX(lng: number): number {
  return Math.floor(((lng + 180) / 360) * 2 ** POI_ZOOM);
}

function tileY(lat: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * 2 ** POI_ZOOM);
}

/** 반경 안의 모든 POI를 가까운 순으로. 타일이 하나라도 실패하면 예외를 던진다. */
export async function loadPoisAround(lng: number, lat: number, radiusM: number): Promise<PoiFeature[]> {
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  const jobs: Promise<TilePoi[]>[] = [];
  for (let x = tileX(lng - dLng); x <= tileX(lng + dLng); x++) {
    for (let y = tileY(lat + dLat); y <= tileY(lat - dLat); y++) jobs.push(loadTile(x, y));
  }
  return (await Promise.all(jobs))
    .flat()
    .map((p) => ({ ...p, distanceM: distanceMeters(lat, lng, p.lat, p.lng) }))
    .filter((p) => p.distanceM <= radiusM)
    .sort((a, b) => a.distanceM - b.distanceM);
}
