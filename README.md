# K-RE 3D · 실제 아파트 단지 3D 투자 지도

**순수 MapLibre GL JS 네이티브 WebGL** 기반의 초경량 한국 부동산 3D 투자 지도입니다(Three.js 미사용 · 단일 WebGL 컨텍스트 · JS gzip 약 `394 kB`).
기존 Cloudflare Worker API(`https://kr-realestate.joark-stock.workers.dev`)와 실시간 연동되며, 네트워크 지연 시 번들된 `public/data/snapshot.json`으로 자동 폴백합니다.

## 주요 기능

- **실제 3D 아파트 단지 & 입지 레이어 (OpenFreeMap)**:
  - 실제 건물 높이·층수 기반 3D 건물 압출, 일조 방위 슬라이더, **라이트 모드 기본** + 주간/노을/야경 전환
  - **13개 레이어 기본 ON**: `3D건물`, `전체단지`, `대표핀`, `학교`, `지하철`, `공원`, `상권`, `병원`, `문화`, `업무지구`, `타워`, `GTX`, `경계`
  - 건물·단지 클릭 시 반경 `300m / 500m / 1km` 직선거리 원 및 주변 시설 연결선 표시
- **수도권 13,474개 실거래 아파트 단지 (`public/data/sudogwon-apts.json`)**:
  - 2024년 이후 국토부 실거래/전세 집계 기반 (63개 시군구, `lawd_cd` 기준 오매핑 보정 완료)
  - 광역 줌 클러스터링 · 근접 줌 실거래가 컬러 도트 및 라벨
  - 실시간 검색(단지/동/구), 지역 필터(전체/서울/경기/인천), 정렬(거래량순/실거래가/전세가율/신축순)
- **단지 심층 분석 & 적정가 엔진**:
  - [`src/fairValueEngine.ts`](src/fairValueEngine.ts): **3-방식 앙상블 적정가**(비교사례 헤도닉 45% · 수익환원 금리민감 30% · 모멘텀·수급 25%) + 면적 환산 보정(`59 / 84 / 114㎡`), 금리 슬라이더, 호가 비교
  - [`src/complexAnalytics.ts`](src/complexAnalytics.ts): 동·구 평균 대비 괴리율, 구/동 내 시세 순위·위치 바, 거래 유동성 등급, 실제 갭(매-전), 전세 하방 안전도, 체크포인트, **유사 비교 단지 TOP 5** (클릭 시 즉시 이동·비교)
  - [`src/valuation.ts`](src/valuation.ts): 8대 팩터(100점, S~D 등급) 종합 점수
  - 권역(구) 배경 지표(`ScorerV3`, 동별 평균가, 12개월 추이, 7대 레이더, 13개 팩터)는 단지 상세에서 접이식으로 제공
- **순수 MapLibre 네이티브 3D 광역뷰 (`src/native3dLayers.ts`)**:
  - 78개 시군구 3D 육각 스코어 타워(`fill-extrusion`) + GTX-A/B/C 노선 + 17개 대표 랜드마크 바닥 헤일로
  - 6대 팩터 가중치 시뮬레이터(`기본 v3` / `ML 최적화` / `갭투자 중심` / `호재 중심`)

## 개발호재

- 원자료는 같은 사업이 지역·수집 때마다 반복됩니다(136행 → 12개 사업). `src/developments.ts` 가 사업 ID와 영향 지역으로 합칩니다.
- 상태·일정·출처는 [`src/developmentFacts.ts`](src/developmentFacts.ts) 에 원문과 대조한 것만 적습니다. 새 사업은 `출처 미확인` 으로 표시됩니다.
- 목록·검색·상세·지도는 모두 `MapUI.selectDevelopment(projectId, regionContext)` 하나로 선택합니다.
- GTX 노선은 역을 직선으로 이은 개략도입니다. 사업지 좌표가 없으면 영향 지역 경계만 표시하고 핀이나 거리는 만들지 않습니다.

## 단지 위치 확정

`sudogwon-apts.json` 의 좌표는 추정값이라 핀·점수·로드뷰의 근거로 쓰지 않습니다.

1. `public/data/apt-addresses.json` 에서 공식 주소를 찾습니다. 시군구·법정동이 같고 공식 이름과 정확히 같으며 지번이 하나뿐이고 건축년도가 맞는 단지만 들어 있습니다.
2. 서울은 검증을 통과한 서울시 공식 좌표가 있으면 그대로 씁니다(지도 검색 없음).
3. 좌표가 없으면 지번·도로명을 카카오 주소 검색(실패하면 OpenStreetMap)으로 바꾸고, 돌아온 주소가 같고 시군구 경계 안일 때만 확정합니다.
4. 공식 자료에 없는 단지만 이름으로 찾습니다. 같은 동에 같은 이름이 여러 곳이면 찾지 않고 이유를 보여 줍니다.

지도 검색으로 얻은 좌표는 저장소에 넣지 않고 각 브라우저에 30일만 보관합니다.

| 자료 | 쓰는 것 | 이용조건 |
|---|---|---|
| [한국부동산원 단지 식별정보](https://www.data.go.kr/data/15106861/fileData.do) | 전국 단지명·지번·도로명 | 제한 없음 |
| [서울시 공동주택 아파트 정보](https://data.seoul.go.kr/dataList/OA-15818/S/1/datasetView.do) | 서울 좌표, 신축 주소 | 제한 없음 |
| [인천 부평구](https://www.data.go.kr/data/3078697/fileData.do)·[서해구](https://www.data.go.kr/data/3078100/fileData.do) 아파트 현황 | 빠진 단지 주소 | 제한 없음 |

[경기도 공동주택 현황](https://www.data.go.kr/data/15061512/fileData.do)은 제4유형(상업적 이용금지·변경금지)이라 쓰지 않습니다. 부동산원 자료의 필지고유번호는 부번이 늘 0000 이라 지번은 주소에서 읽습니다.

```bash
node scripts/build-addresses.mjs reb=<csv>@2026-08-31 seoul=<csv>@2026-12-24 bupyeong=<csv>@2026-02-01 seohae=<csv>@2026-02-13
```

## 시험

```bash
npm test                          # 단위 시험
npm run build && npm run test:ui  # Chrome 하나로 화면 시험 (ONLY=이름일부)
RUNS=3 node tests/perf/measure.mjs 전=이전/dist 후=dist   # 성능 비교
```

## 개발 및 빌드

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # tsc --noEmit && vite build -> dist/
npm run preview  # http://localhost:4173
```

## Cloudflare 배포

```bash
# 1) Workers Static Assets 배포 (wrangler.toml 기준, dist/ 5.1 MB)
npm run build
npx wrangler deploy

# 2) 또는 Cloudflare Pages 배포
npx wrangler pages deploy dist --project-name kr-realestate-3d
```

Cloudflare 대시보드에서 이 GitHub 리포지토리를 연결할 경우:
- **Build command**: `npm run build`
- **Deploy command**: `npx wrangler deploy` (Workers) 또는 출력 디렉터리 `dist` (Pages)

기존 `jinukahn98-lab/korealestate` 프로덕션 워커(`kr-realestate`)와 분리된 독립 앱(`kr-realestate-3d`)으로 구성되어 있습니다.
