import { afterEach, expect, it, vi } from 'vitest';
import { fetchBytes } from '../../src/amenityTiles';

afterEach(() => vi.unstubAllGlobals());
const stub = (...steps: (() => Response)[]) => {
  const f = vi.fn(async () => steps[Math.min(f.mock.calls.length, steps.length) - 1]());
  vi.stubGlobal('fetch', f);
  return f;
};
const cut = () => { throw new TypeError('network'); };

it('끊긴 요청은 한 번만 다시 받는다', async () => {
  const f = stub(cut, () => new Response('ok'));
  expect(new TextDecoder().decode(await fetchBytes('x'))).toBe('ok');
  expect(f).toHaveBeenCalledTimes(2);
});

it('두 번 실패하면 실패로 끝나고, 4xx 는 다시 보내지 않는다', async () => {
  const f = stub(cut);
  await expect(fetchBytes('x')).rejects.toThrow('network');
  expect(f).toHaveBeenCalledTimes(2);
  const g = stub(() => new Response('', { status: 404 }));
  await expect(fetchBytes('x')).rejects.toThrow('404');
  expect(g).toHaveBeenCalledTimes(1);
});
