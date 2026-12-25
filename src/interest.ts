/**
 * 관심 주제 표본. 순위나 인기도가 아니다. sources 가 빈 주제는 공개 반응을 확인하지 못한 가설이며 화면에도 그렇게 적는다.
 * 조회수는 본 시각을 함께 적은 것만 싣는다. 글은 옮기지 않고 제목·날짜·주소와 직접 쓴 요약만 둔다.
 */

export interface InterestSource { kind: '영상' | '공개 토론' | '공식'; title: string; publisher: string; date: string; url: string; note?: string; seen?: { views: number; likes: number; at: string } }
export type InterestAction = { label: string } & ({ kind: 'region'; region: string } | { kind: 'sort'; sort: 'trades' | 'jeonse' } | { kind: 'tab'; tab: 'ranking' | 'dev' | 'cyk' });
export interface InterestCard { id: string; title: string; summary: string; unknown: string; sources: InterestSource[]; action?: InterestAction }

export const INTEREST_ASOF = '2026-12-25';

export const INTEREST: InterestCard[] = [
  {
    id: 'correction', title: '서울·강남 가격 조정과 급매', summary: '강남권 하락의 배경과 세금, 급매물, 내년 전월세 전망을 다룬 해설 영상입니다.',
    unknown: '호가와 급매 여부는 앱에 없습니다. 신고된 실거래만 볼 수 있습니다.',
    sources: [{ kind: '영상', title: '"이번 하락은 좀 다릅니다"...강남의 주인이 바뀌고 있다, 이제부터 시장에 벌어질 일', publisher: '교양이를 부탁해(유튜브 @sbs_explained)', date: '2026-12-03', url: 'https://www.youtube.com/watch?v=nmj99jdsUg8', seen: { views: 229086, likes: 800, at: '2026-12-25 12:48' } }],
    action: { kind: 'region', region: '서울특별시 강남구', label: '강남구 실거래 보기' },
  },
  {
    id: 'lease', title: '전세 갱신과 2027년 부담', summary: '2023년에 맺은 전세가 갱신을 거쳐 만기를 맞을 때의 보증금 부담을 다룬 보도와, 2027년 전월세를 묻는 공개 토론입니다.',
    unknown: '새 계약과 갱신 계약이 나뉜 값은 없습니다. 둘을 합친 평균만 있습니다.',
    sources: [
      { kind: '영상', title: '8억 전셋집, 4년만에 무려 13억 됐다/아파트 전세값 폭등..내년부터 본격화', publisher: 'KBS News', date: '2026-12-03', url: 'https://www.youtube.com/watch?v=m6XAYG1KNjg', seen: { views: 86543, likes: 270, at: '2026-12-25 12:48' } },
      { kind: '공개 토론', title: '2027년 역대급 전월세난', publisher: '블라인드 부동산', date: '12.01', note: '페이지에 연도가 적혀 있지 않음', url: 'https://www.teamblind.com/kr/post/2027%EB%85%84-%EC%97%AD%EB%8C%80%EA%B8%89-%EC%A0%84%EC%9B%94%EC%84%B8%EB%82%9C-qtth10r0' },
    ],
    action: { kind: 'sort', sort: 'jeonse', label: '전세가율순 단지 보기' },
  },
  {
    id: 'budget', title: '예산과 다달이 갚을 돈', summary: '가진 돈과 대출로 매달 얼마를 부담하게 되는지 묻는 주제입니다.',
    unknown: '소득과 대출 규제로 살 수 있는 금액을 셈하는 기능은 아직 없습니다. 단지 상세의 가정 계산기는 넣은 숫자만 계산합니다.',
    sources: [{ kind: '공개 토론', title: '뽐뿌 부동산포럼 공개 질문', publisher: '뽐뿌', date: '2026-10-20', note: '글 제목을 확인하지 못해 적지 않음', url: 'https://www.ppomppu.co.kr/zboard/view.php?id=house&no=259474' }],
  },
  {
    id: 'commute', title: '지역과 출퇴근', summary: '사는 곳과 일터의 거리를 함께 따져 보는 주제입니다.',
    unknown: '통근 시간 자료는 없습니다. 단지 상세에 업무지구까지의 직선거리만 있습니다.', sources: [],
    action: { kind: 'tab', tab: 'ranking', label: '지역 목록 보기' },
  },
  {
    id: 'asking', title: '84㎡ 실거래와 호가, 거래량', summary: '같은 84㎡라도 신고된 거래와 부르는 값, 거래량을 나누어 보는 주제입니다.',
    unknown: '호가 자료는 없습니다. 84㎡만 모아 보는 필터도 아직 없고, 단지 상세에서 실제 전용면적을 고를 수 있습니다.', sources: [],
    action: { kind: 'sort', sort: 'trades', label: '거래량순 단지 보기' },
  },
  {
    id: 'redevelopment', title: '재건축 이주와 분담금', summary: '정비사업이 어느 단계인지, 이주와 분담금을 얼마나 알 수 있는지 살피는 주제입니다.',
    unknown: '이주 시기와 분담금 자료는 없습니다. 출처가 확인된 사업 상태만 볼 수 있습니다.', sources: [],
    action: { kind: 'tab', tab: 'dev', label: '개발 사업 보기' },
  },
  {
    id: 'subscription', title: '청약과 입주', summary: '공고 일정과 공급 세대수, 입주 예정을 공식 공고로 확인하는 주제입니다.',
    unknown: '당첨 가능성은 계산하지 않습니다.', sources: [],
    action: { kind: 'tab', tab: 'cyk', label: '청약 자료 보기' },
  },
];

/** 공식 자료는 관심 주제와 섞지 않고 따로 둔다 */
export const OFFICIAL_LINKS: (InterestSource & { schedule?: { opens: string; closes: string; result: string } })[] = [
  { kind: '공식', title: '주간아파트가격동향조사 시계열통계표', publisher: '한국부동산원 R-ONE', date: '2026-12-24', url: 'https://www.reb.or.kr/r-one/portal/bbs/rpt/selectBulletinPage.do?bbsCd=RPT&seq=3140', note: '12월 3주 시계열 파일이 있는 페이지입니다. 수치는 앱에 옮기지 않았습니다.' },
  { kind: '공식', title: '영등포자이 디그니티(조합원 취소분)', publisher: '청약홈', date: '2026-12-23', url: 'https://www.applyhome.co.kr/ai/aia/selectAPTLttotPblancDetail.do?houseManageNo=2026000651&pblancNo=2026000651', note: '일반공급 4세대. 1순위 해당지역 2027-01-04, 기타지역 01-05, 2순위 01-06, 발표 01-12. 앱의 청약 자료에는 아직 없어 공고로만 이어집니다.', schedule: { opens: '2027-01-04', closes: '2027-01-06', result: '2027-01-12' } },
];

/** 공고에 적힌 날짜로만 정한다. 실제 접수 상태를 조회한 값이 아니다 */
export function scheduleState(s: { opens: string; closes: string; result: string }, today: string): string {
  return today < s.opens ? '접수 전' : today <= s.closes ? '접수 기간' : today < s.result ? '발표 전' : '발표일 지남';
}
