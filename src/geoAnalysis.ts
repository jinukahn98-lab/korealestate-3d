import { JOB_HUBS, type JobHub } from './locationData';

export type SchoolLevel = 'elementary' | 'middle' | 'high' | 'kindergarten' | 'university' | 'other';
export type AmenityCategory = 'rail' | 'school' | 'park' | 'retail' | 'hospital' | 'culture';

export interface NearbyAmenity {
  name: string;
  category: AmenityCategory;
  schoolLevel?: SchoolLevel;
  levelLabel: string;
  color: string;
  lng: number;
  lat: number;
  distanceM: number;
  walkMin: number;
}

export interface NearestJobHub {
  hub: JobHub;
  distanceKm: number;
}

export interface LocationScores {
  total: number;
  transit: number;
  school: number;
  park: number;
  retail: number;
  hospital: number;
  job: number;
}

export interface NearbyAnalysis {
  centerLng: number;
  centerLat: number;
  schools: NearbyAmenity[];
  stations: NearbyAmenity[];
  parks: NearbyAmenity[];
  retail: NearbyAmenity[];
  hospitals: NearbyAmenity[];
  culture: NearbyAmenity[];
  nearestJobs: NearestJobHub[];
  scores: LocationScores;
  badges: { label: string; cls: string; icon: string }[];
  hasElementary300m: boolean;
  hasSchool500m: boolean;
  hasStation500m: boolean;
}

export interface ReverseGeocodeResult {
  name: string;
  road: string;
  dong: string;
  displayName: string;
}

export const AMENITY_META: Record<AmenityCategory, { label: string; color: string; icon: string }> = {
  rail: { label: '지하철·교통', color: '#6366f1', icon: '🚇' },
  school: { label: '학교·학군', color: '#10b981', icon: '🏫' },
  park: { label: '공원·녹지', color: '#22c55e', icon: '🌳' },
  retail: { label: '상권·마트', color: '#f97316', icon: '🛒' },
  hospital: { label: '병원·의료', color: '#f43f5e', icon: '🏥' },
  culture: { label: '문화·체육', color: '#14b8a6', icon: '🎭' },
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

export function classifySchool(name: string, cls: string, subclass: string): { level: SchoolLevel; label: string } {
  const n = name.trim();
  const sub = (subclass || '').toLowerCase();
  if (n.includes('초등학교') || n.endsWith('초교') || n.endsWith('초') || sub.includes('elementary') || sub.includes('primary')) {
    return { level: 'elementary', label: '초등' };
  }
  if (n.includes('중학교') || n.endsWith('중교') || n.endsWith('중') || sub.includes('middle')) {
    return { level: 'middle', label: '중학' };
  }
  if (n.includes('고등학교') || n.includes('외국어고') || n.includes('과학고') || n.endsWith('고교') || n.endsWith('고') || sub.includes('high')) {
    return { level: 'high', label: '고등' };
  }
  if (n.includes('유치원') || n.includes('어린이집') || cls === 'kindergarten' || sub.includes('kindergarten')) {
    return { level: 'kindergarten', label: '유치' };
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

export function computeLocationScores(
  schools: NearbyAmenity[],
  stations: NearbyAmenity[],
  parks: NearbyAmenity[],
  retail: NearbyAmenity[],
  hospitals: NearbyAmenity[],
  nearestJobs: NearestJobHub[]
): { scores: LocationScores; badges: { label: string; cls: string; icon: string }[] } {
  const stations500 = stations.filter((s) => s.distanceM <= 550);
  const stations900 = stations.filter((s) => s.distanceM <= 950);
  const hasElem300 = schools.some((s) => s.schoolLevel === 'elementary' && s.distanceM <= 330);
  const schools500 = schools.filter((s) => s.distanceM <= 550);
  const parks500 = parks.filter((p) => p.distanceM <= 550);
  const retail500 = retail.filter((r) => r.distanceM <= 550);
  const hosp700 = hospitals.filter((h) => h.distanceM <= 750);

  // Transit score (0-100)
  let transit = 30;
  if (stations.length) {
    const minD = stations[0].distanceM;
    transit = Math.min(100, (minD <= 350 ? 85 : minD <= 550 ? 74 : minD <= 900 ? 58 : 42) + Math.min(15, stations900.length * 6));
  } else if (nearestJobs[0]?.distanceKm <= 6) {
    transit = 52;
  }

  // School score (0-100)
  const school = Math.min(
    100,
    (hasElem300 ? 82 : schools500.length >= 2 ? 72 : schools.length >= 3 ? 62 : schools.length > 0 ? 48 : 30) +
      Math.min(18, schools.length * 2.2)
  );

  // Park / Green score (0-100)
  const park = Math.min(
    100,
    (parks500.length >= 2 ? 84 : parks500.length === 1 ? 72 : parks.length > 0 ? 56 : 32) +
      Math.min(16, parks.length * 3)
  );

  // Retail / Living convenience score (0-100)
  const retailScore = Math.min(
    100,
    (retail500.length >= 4 ? 86 : retail500.length >= 2 ? 72 : retail.length >= 2 ? 58 : retail.length > 0 ? 45 : 28) +
      Math.min(14, retail.length * 1.8)
  );

  // Hospital / Medical score (0-100)
  const hospital = Math.min(
    100,
    (hosp700.length >= 3 ? 84 : hosp700.length >= 1 ? 70 : hospitals.length > 0 ? 54 : 30) +
      Math.min(16, hospitals.length * 3)
  );

  // Job proximity score (0-100)
  const j0 = nearestJobs[0];
  let job = 35;
  if (j0) {
    const tierBonus = j0.hub.tier === 1 ? 10 : 0;
    const distScore =
      j0.distanceKm <= 2.5 ? 90 : j0.distanceKm <= 5 ? 80 : j0.distanceKm <= 9 ? 68 : j0.distanceKm <= 15 ? 54 : 38;
    job = Math.min(100, distScore + tierBonus);
  }

  const total = Math.round(transit * 0.25 + school * 0.2 + job * 0.2 + park * 0.12 + retailScore * 0.13 + hospital * 0.1);

  const badges: { label: string; cls: string; icon: string }[] = [];
  if (hasElem300) badges.push({ label: '초품아', cls: 'elem', icon: '🏫' });
  else if (schools500.length >= 2) badges.push({ label: '학세권', cls: 'sch', icon: '📚' });

  if (stations500.length >= 2) badges.push({ label: '더블역세권', cls: 'rail', icon: '🚇' });
  else if (stations500.length === 1) badges.push({ label: '역세권', cls: 'rail', icon: '🚇' });

  if (parks500.length >= 1) badges.push({ label: '공세권', cls: 'park', icon: '🌳' });
  if (retail500.length >= 3) badges.push({ label: '슬세권', cls: 'retail', icon: '🛒' });
  if (hosp700.length >= 2) badges.push({ label: '의세권', cls: 'hosp', icon: '🏥' });
  if (j0 && j0.distanceKm <= 4.5) badges.push({ label: '직주근접', cls: 'job', icon: '💼' });

  return {
    scores: {
      total,
      transit: Math.round(transit),
      school: Math.round(school),
      park: Math.round(park),
      retail: Math.round(retailScore),
      hospital: Math.round(hospital),
      job: Math.round(job),
    },
    badges,
  };
}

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

const forwardCache = new Map<string, { lng: number; lat: number } | null>();

export async function forwardGeocodeComplex(
  region: string,
  dong: string,
  name: string,
  nearLat: number,
  nearLng: number
): Promise<{ lng: number; lat: number } | null> {
  const key = `${region}|${dong}|${name}`;
  if (forwardCache.has(key)) return forwardCache.get(key)!;

  try {
    const q = encodeURIComponent(`${region} ${dong} ${name}`.trim());
    const dLng = 0.08;
    const dLat = 0.06;
    const viewbox = `${(nearLng - dLng).toFixed(4)},${(nearLat + dLat).toFixed(4)},${(nearLng + dLng).toFixed(4)},${(nearLat - dLat).toFixed(4)}`;
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=kr&limit=3&accept-language=ko&viewbox=${viewbox}&bounded=1&q=${q}`;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3200);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    window.clearTimeout(timer);
    if (!res.ok) {
      forwardCache.set(key, null);
      return null;
    }
    const items = await res.json();
    if (!Array.isArray(items) || !items.length) {
      forwardCache.set(key, null);
      return null;
    }
    const best = items[0];
    const lat = Number(best.lat);
    const lng = Number(best.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || distanceMeters(nearLat, nearLng, lat, lng) > 7000) {
      forwardCache.set(key, null);
      return null;
    }
    const out = { lng, lat };
    forwardCache.set(key, out);
    return out;
  } catch {
    forwardCache.set(key, null);
    return null;
  }
}
