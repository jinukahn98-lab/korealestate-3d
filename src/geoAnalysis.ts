import type { IdentityProof } from './addressBook';
import type { AmenityCategory, AmenitySource, NearbyAmenity } from './amenities';
import type { ConfirmedLocation, Unresolved } from './locationResolver';
import { JOB_HUBS, type JobHub } from './locationData';

export type SchoolLevel = 'elementary' | 'middle' | 'high' | 'kindergarten' | 'university' | 'other';

export interface NearestJobHub {
  hub: JobHub;
  distanceKm: number;
}

/**
 * pending: 위치·시설 확인 중 / ready: 모두 확정 / poi-failed: 위치는 확정, 시설 실패
 * unresolved: 위치를 확정할 수 없음 / location-error: 위치 검색 통신 실패
 * ready 일 때만 주변 거리와 개수를 보여 줄 수 있다.
 */
export type AnalysisStatus = 'pending' | 'ready' | 'poi-failed' | 'unresolved' | 'location-error';

export interface NearbyAnalysis {
  status: AnalysisStatus;
  /** 확정된 위치. 없으면 핀·반경·로드뷰도 표시하지 않는다. */
  location: ConfirmedLocation | null;
  /** status 가 unresolved 일 때 그 이유 */
  unresolved?: Unresolved;
  /** 어느 공식 단지에 이었는지. 이어지지 않았으면 없다 */
  proof?: IdentityProof;
  /** 둘레에서 읽은 시설. 받지 않았으면 null */
  amenities: AmenitySource | null;
  nearestJobs: NearestJobHub[];
}

export interface ReverseGeocodeResult {
  name: string;
  road: string;
  dong: string;
  displayName: string;
}

export const AMENITY_META: Record<AmenityCategory, { label: string; color: string; icon: string }> = {
  mart: { label: '마트', color: '#f97316', icon: '🛒' },
  convenience: { label: '편의점', color: '#b45309', icon: '🏪' },
  pharmacy: { label: '약국', color: '#0891b2', icon: '💊' },
  mall: { label: '쇼핑·시장', color: '#a16207', icon: '🏬' },
  rail: { label: '지하철', color: '#6366f1', icon: '🚇' },
  school: { label: '학교', color: '#10b981', icon: '🏫' },
  park: { label: '공원', color: '#22c55e', icon: '🌳' },
  hospital: { label: '병원', color: '#f43f5e', icon: '🏥' },
  culture: { label: '문화', color: '#14b8a6', icon: '🎭' },
};

const EARTH_R = 6371000;

export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * EARTH_R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** 직선거리를 분속 78m 로 나눈 어림값. 실제 보행 경로가 아니다. */
export function estimateWalkMin(straightM: number): number {
  return Math.max(1, Math.round(straightM / 78));
}

export function straightWalkLabel(a: Pick<NearbyAmenity, 'distanceM' | 'walkMin'>): string {
  return `직선 ${a.distanceM.toLocaleString('ko-KR')}m · 도보 약 ${a.walkMin}분(추정)`;
}

export function classifySchool(name: string, cls: string, subclass: string): { level: SchoolLevel; label: string } {
  const n = name.trim();
  const sub = (subclass || '').toLowerCase();
  // '○○초등학교병설유치원'은 유치원이다
  if (n.includes('유치원') || n.includes('어린이집') || cls === 'kindergarten' || sub.includes('kindergarten')) {
    return { level: 'kindergarten', label: '유치' };
  }
  if (n.includes('초등학교') || n.endsWith('초교') || n.endsWith('초') || sub.includes('elementary') || sub.includes('primary')) {
    return { level: 'elementary', label: '초등' };
  }
  if (n.includes('중학교') || n.endsWith('중교') || n.endsWith('중') || sub.includes('middle')) {
    return { level: 'middle', label: '중학' };
  }
  if (n.includes('고등학교') || n.includes('외국어고') || n.includes('과학고') || n.endsWith('고교') || n.endsWith('고') || sub.includes('high')) {
    return { level: 'high', label: '고등' };
  }
  if (n.includes('대학교') || n.includes('대학') || cls === 'college' || cls === 'university') {
    return { level: 'university', label: '대학' };
  }
  return { level: 'other', label: '학교' };
}

export function schoolLevelColor(level: SchoolLevel | undefined): string {
  switch (level) {
    case 'elementary':
      return '#10b981';
    case 'middle':
      return '#0ea5e9';
    case 'high':
      return '#f59e0b';
    case 'kindergarten':
      return '#f472b6';
    case 'university':
      return '#8b5cf6';
    default:
      return '#14b8a6';
  }
}

export function findNearestJobHubs(lat: number, lng: number, count = 2): NearestJobHub[] {
  return JOB_HUBS.map((hub) => ({
    hub,
    distanceKm: Math.round((distanceMeters(lat, lng, hub.lat, hub.lng) / 1000) * 10) / 10,
  }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, count);
}

/** 시설을 찾는 직선 거리 */
export const NEARBY_RADIUS_M = 1200;

export function makeCircleFeature(
  lng: number,
  lat: number,
  radiusMeters: number,
  props: Record<string, unknown> = {},
  steps = 64
): GeoJSON.Feature<GeoJSON.Polygon> {
  const coords: [number, number][] = [];
  const dLat = radiusMeters / 111320;
  const dLng = radiusMeters / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    coords.push([lng + Math.cos(theta) * dLng, lat + Math.sin(theta) * dLat]);
  }
  return {
    type: 'Feature',
    properties: props,
    geometry: { type: 'Polygon', coordinates: [coords] },
  };
}

const reverseCache = new Map<string, ReverseGeocodeResult | null>();

export async function reverseGeocodeBuilding(
  lat: number,
  lng: number
): Promise<ReverseGeocodeResult | null> {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (reverseCache.has(key)) return reverseCache.get(key)!;

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=ko&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    window.clearTimeout(timer);
    if (!res.ok) {
      reverseCache.set(key, null);
      return null;
    }
    const data = await res.json();
    const addr = data.address || {};
    const name = String(data.name || addr.residential || addr.building || addr.apartments || '').trim();
    const road = String(addr.road || addr.street || '').trim();
    const dong = String(addr.suburb || addr.quarter || addr.neighbourhood || addr.borough || addr.town || '').trim();
    const out: ReverseGeocodeResult = {
      name: name || (road ? `${road} 건물` : '선택 건축물'),
      road,
      dong,
      displayName: String(data.display_name || ''),
    };
    reverseCache.set(key, out);
    return out;
  } catch {
    reverseCache.set(key, null);
    return null;
  }
}
