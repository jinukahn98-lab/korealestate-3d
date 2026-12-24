/** 배포할 때 잰 자료 파일의 바이트 수 (vite.config.ts 가 넣는다). 덜 받은 파일을 알아내는 데 쓴다. */
declare const __DATA_BYTES__: Record<string, number> | undefined;
const BYTES: Record<string, number> = typeof __DATA_BYTES__ === 'undefined' ? {} : __DATA_BYTES__;

export type DatasetFailure = 'network' | 'http' | 'size' | 'format';

export class DatasetError extends Error {
  constructor(public kind: DatasetFailure, public file: string, detail: string, public retryable = true) {
    super(`${file}: ${detail}`);
    this.name = 'DatasetError';
  }
}

export const RETRY = { delays: [400, 1200, 3000], timeoutMs: 30_000 };

export interface DatasetOptions {
  /** 다시 받기 직전에 부른다. attempt 는 2부터. */
  onRetry?: (attempt: number, of: number, why: DatasetFailure) => void;
  delays?: number[];
  bytes?: number;
}

async function once<T>(file: string, check: (data: T) => string | null, attempt: number, bytes: number | undefined): Promise<T> {
  let raw: ArrayBuffer;
  try {
    // 다시 받을 때는 브라우저에 남은 덜 받은 사본을 쓰지 않는다.
    const res = await fetch(`./data/${file}`, { signal: AbortSignal.timeout(RETRY.timeoutMs), ...(attempt > 1 ? { cache: 'reload' as const } : {}) });
    if (!res.ok) throw new DatasetError('http', file, `응답 ${res.status}`, res.status >= 500 || res.status === 408 || res.status === 429);
    raw = await res.arrayBuffer();
  } catch (err) {
    if (err instanceof DatasetError) throw err;
    throw new DatasetError('network', file, err instanceof Error ? err.message : '전송이 끊김');
  }
  if (bytes !== undefined && raw.byteLength !== bytes) throw new DatasetError('size', file, `${raw.byteLength} / ${bytes} 바이트`);
  let data: T;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) as T;
  } catch {
    throw new DatasetError('format', file, '내용을 읽을 수 없음');
  }
  const problem = check(data);
  if (problem) throw new DatasetError('format', file, problem);
  return data;
}

/** 묶음 자료 하나를 받는다. 크기와 형식이 맞는 것만 돌려주고, 끊기면 간격을 늘려 정해진 횟수만 다시 받는다. */
export async function fetchDataset<T>(file: string, check: (data: T) => string | null, opts: DatasetOptions = {}): Promise<T> {
  const delays = opts.delays ?? RETRY.delays;
  for (let attempt = 1; ; attempt++) {
    try {
      return await once(file, check, attempt, opts.bytes ?? BYTES[file]);
    } catch (err) {
      const e = err as DatasetError;
      if (!e.retryable || attempt > delays.length) throw e;
      opts.onRetry?.(attempt + 1, delays.length + 1, e.kind);
      // 여러 접속이 한꺼번에 몰리지 않게 조금 흩뜨린다.
      await new Promise((r) => setTimeout(r, delays[attempt - 1] * (0.8 + Math.random() * 0.4)));
    }
  }
}

/** 사용자에게 보일 이유 */
export function failureText(err: unknown): string {
  const kind = err instanceof DatasetError ? err.kind : null;
  if (kind === 'network') return '전송이 끊겨 자료를 다 받지 못했습니다.';
  if (kind === 'http') return '서버가 자료를 보내지 못했습니다.';
  if (kind === 'size') return '받은 자료의 크기가 맞지 않습니다. 사이트가 새로 배포됐다면 새로고침해 주세요.';
  if (kind === 'format') return '받은 자료가 온전하지 않아 쓰지 않았습니다.';
  return '화면을 준비하지 못했습니다.';
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const CHECKS = {
  geojson: (d: GeoJSON.FeatureCollection) =>
    d?.type === 'FeatureCollection' && Array.isArray(d.features) && d.features.length > 0 && d.features.every((f) => f?.geometry && f.properties) ? null : '지역 경계 형식이 다름',
  snapshot: (d: { regions?: unknown; monthly?: unknown; cheongyak?: unknown; development?: unknown }) =>
    Array.isArray(d?.regions) && d.regions.length > 0 && d.regions.every((r) => isObject(r) && typeof r.region === 'string') && isObject(d.monthly) ? null : '지역 자료 형식이 다름',
  apts: (d: { rows?: unknown }) =>
    Array.isArray(d?.rows) && d.rows.length > 0 && d.rows.every((r) => Array.isArray(r) && r.length >= 14 && typeof r[0] === 'string' && typeof r[1] === 'string') ? null : '단지 자료 형식이 다름',
  object: (d: unknown) => (isObject(d) && Object.keys(d).length > 0 ? null : '빈 자료'),
};
