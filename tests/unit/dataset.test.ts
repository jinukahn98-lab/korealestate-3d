import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECKS, DatasetError, failureText, fetchDataset, type DatasetFailure } from '../../src/dataset';

afterEach(() => vi.unstubAllGlobals());
const good = { rows: [['은마', '서울특별시 강남구', '대치동', 127, 37, 1979, 20, 84, '2026-07-01', 21, 3, 0, 0, 0]] };
const body = JSON.stringify(good), size = new TextEncoder().encode(body).length;
type Step = Error | { status?: number; body: string };
/** 차례로 다른 응답을 준다. 마지막 응답은 되풀이한다. */
function serve(...steps: Step[]) {
  const f = vi.fn(async (_url: string, _init?: RequestInit) => {
    const s = steps[Math.min(f.mock.calls.length, steps.length) - 1];
    if (s instanceof Error) throw s;
    return new Response(s.body, { status: s.status ?? 200 });
  });
  vi.stubGlobal('fetch', f);
  return f;
}
const cut = new TypeError('net::ERR_QUIC_PROTOCOL_ERROR');
const get = (onRetry?: (n: number, of: number, why: DatasetFailure) => void) => fetchDataset('sudogwon-apts.json', CHECKS.apts, { delays: [1, 1, 1], bytes: size, onRetry });

describe('묶음 자료 받기', () => {
  it('전송이 끊기면 다시 받고, 다시 받을 때는 남은 사본을 쓰지 않는다', async () => {
    const f = serve(cut, { status: 503, body: '' }, { body });
    const seen: unknown[] = [];
    await expect(get((n, of, why) => seen.push([n, of, why]))).resolves.toEqual(good);
    expect(seen).toEqual([[2, 4, 'network'], [3, 4, 'http']]);
    expect(f.mock.calls.map(([, i]) => i?.cache)).toEqual([undefined, 'reload', 'reload']);
  });
  it('덜 받은 파일, 크기가 다른 파일, 형식이 다른 파일은 쓰지 않는다', async () => {
    const kinds = async (b: string) => { serve({ body: b }); return get().catch((e: DatasetError) => e.kind); };
    expect(await kinds(body.slice(0, -20))).toBe('size');
    expect(await kinds('x'.repeat(size))).toBe('format');
    expect(await kinds('{"rows":[]}'.padEnd(size))).toBe('format');
    serve({ body: body.slice(0, -20) }, { body });
    await expect(get()).resolves.toEqual(good);
  });
  it('정해진 횟수만 시도하고 이유를 남긴다', async () => {
    const f = serve(cut);
    const err = await get().catch((e) => e);
    expect(f).toHaveBeenCalledTimes(4);
    expect(err).toMatchObject({ kind: 'network' });
    expect(failureText(err)).toMatch(/끊겨/);
  });
  it('없는 파일은 다시 받지 않는다', async () => {
    const f = serve({ status: 404, body: '' });
    await expect(get()).rejects.toMatchObject({ kind: 'http' });
    expect(f).toHaveBeenCalledTimes(1);
  });
});
