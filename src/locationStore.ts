import type { ConfirmedLocation } from './locationResolver';

export interface LocationStore {
  get(key: string, address: string): ConfirmedLocation | null;
  set(key: string, address: string, location: ConfirmedLocation): void;
}

const NAME = 'kre3d.confirmed-locations.v1';
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const MAX_ITEMS = 300;

interface Saved {
  address: string;
  savedAt: number;
  location: ConfirmedLocation;
}

/**
 * 공식 주소로 확정된 좌표만 이 브라우저에 30일 보관한다.
 * 공식 주소가 바뀌었거나, 좌표가 시군구 경계를 벗어나거나, 형식이 깨진 값은 쓰지 않는다.
 */
export function browserLocationStore(isInside: (key: string, lng: number, lat: number) => boolean, now = () => Date.now()): LocationStore {
  const read = (): Record<string, Saved> => {
    try {
      const all: unknown = JSON.parse(localStorage.getItem(NAME) ?? '{}');
      return all && typeof all === 'object' ? (all as Record<string, Saved>) : {};
    } catch {
      return {};
    }
  };
  return {
    get(key, address) {
      const all = read();
      const hit = Object.hasOwn(all, key) ? all[key] : null;
      const loc = hit?.location;
      if (!hit || !loc || hit.address !== address || loc.status !== 'resolved' || loc.basis !== 'official') return null;
      const age = now() - hit.savedAt;
      if (!(age >= 0 && age < MAX_AGE_MS)) return null;
      return Number.isFinite(loc.lng) && Number.isFinite(loc.lat) && isInside(key, loc.lng, loc.lat) ? loc : null;
    },
    set(key, address, location) {
      if (location.basis !== 'official') return;
      const kept = Object.entries(read())
        .filter(([k]) => k !== key)
        .sort((a, b) => b[1].savedAt - a[1].savedAt)
        .slice(0, MAX_ITEMS - 1);
      try {
        localStorage.setItem(NAME, JSON.stringify(Object.fromEntries([[key, { address, savedAt: now(), location }], ...kept])));
      } catch {
        /* 저장 공간이 없거나 막혀 있으면 이번 화면에서만 쓴다. */
      }
    },
  };
}
