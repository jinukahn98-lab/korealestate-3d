import { describe, expect, it } from 'vitest';
import { INTEREST, INTEREST_ASOF, OFFICIAL_LINKS, scheduleState } from '../../src/interest';

describe('관심 주제', () => {
  it('출처마다 제목·날짜·https 주소가 있고 조회수는 본 시각과 함께만 있다', () => {
    expect(new Set(INTEREST.map((c) => c.id)).size).toBe(INTEREST.length);
    for (const s of [...INTEREST.flatMap((c) => c.sources), ...OFFICIAL_LINKS]) {
      expect(s.title && s.publisher && s.date).toBeTruthy(); expect(new URL(s.url).protocol).toBe('https:');
      if (s.seen) { expect(s.seen.at).toMatch(/^2026-12-25 \d\d:\d\d$/); expect(s.seen.at.startsWith(INTEREST_ASOF)).toBe(true); }
      if (/^\d{4}/.test(s.date)) expect(s.date <= INTEREST_ASOF).toBe(true); else expect(s.note).toMatch(/연도/);
    }
  });
  it('앱에 없는 것을 카드마다 적고, 순위나 인기를 말하지 않는다', () => {
    for (const c of INTEREST) { expect(c.unknown.length).toBeGreaterThan(5); expect(JSON.stringify([c.title, c.summary])).not.toMatch(/순위|인기|1위|추천|화제/); expect(c.sources.length > 0 || c.action).toBeTruthy(); }
    expect(INTEREST.flatMap((c) => c.sources).some((s) => s.kind === '공식')).toBe(false);
  });
  it('출처가 없는 네 주제만 가설로 남고, 출처 있는 셋과 공식 둘은 따로다', () => {
    expect(INTEREST.filter((c) => !c.sources.length).map((c) => c.id)).toEqual(['commute', 'asking', 'redevelopment', 'subscription']); expect(OFFICIAL_LINKS.length).toBe(2);
  });
  it('청약 상태는 공고 날짜로만 정한다', () => {
    const s = OFFICIAL_LINKS.find((x) => x.schedule)!.schedule!;
    expect(['2026-12-25', '2027-01-03', '2027-01-04', '2027-01-06', '2027-01-07', '2027-01-12'].map((d) => scheduleState(s, d))).toEqual(['접수 전', '접수 전', '접수 기간', '접수 기간', '발표 전', '발표일 지남']);
  });
});
