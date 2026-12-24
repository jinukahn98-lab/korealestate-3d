# K-RE 3D · 실제 아파트 단지 3D 투자 지도

**순수 MapLibre GL JS 네이티브 WebGL** 기반의 초경량 한국 부동산 3D 투자 지도입니다(Three.js 미사용 · 단일 WebGL 컨텍스트 · JS gzip 약 `394 kB`).
기존 Cloudflare Worker API(`https://kr-realestate.joark-stock.workers.dev`)와 실시간 연동되며, 네트워크 지연 시 번들된 `public/data/snapshot.json`으로 자동 폴백합니다.

## 주요 기능

- **실제 3D 아파트 단지 & 입지 레이어 (OpenFreeMap)**:
  - OpenStreetMap 외곽선과 높이(추정)로 그린 무채색 3D 건물, 일조 방위 슬라이더, **라이트 모드 기본** + 주간/노을/야경 전환
  - **13개 레이어 기본 ON**: `3D건물`, `전체단지`, `대표핀`, `학교`, `지하철`, `공원`, `상권`, `병원`, `문화`, `업무지구`, `타워`, `GTX`, `경계`
  - 건물·단지 클릭 시 반경 `300m / 500m / 1km` 직선거리 원 및 주변 시설 연결선 표시
- **수도권 13,474개 실거래 아파트 단지 (`public/data/sudogwon-apts.json`)**:
  - 2024년 이후 국토부 실거래/전세 집계 기반 (63개 시군구, `lawd_cd` 기준 오매핑 보정 완료)
  - 광역 줌 클러스터링 · 근접 줌 실거래가 컬러 도트 및 라벨
  - 실시간 검색(단지/동/구), 지역 필터(전체/서울/경기/인천), 정렬(거래량순/실거래가/전세가율/신축순)
- **단지 심층 분석 & 참고 가격**:
  - [`src/fairValueEngine.ts`](src/fairValueEngine.ts): 검증되지 않은 모델 참고 가격. 신뢰도·저평가 판정은 내지 않습니다
  - [`src/complexAnalytics.ts`](src/complexAnalytics.ts): 동·구 평균 대비 괴리율, 구/동 내 시세 순위·위치 바, 거래 유동성 등급, 실제 갭(매-전), 전세 하방 안전도, 체크포인트, **유사 비교 단지 TOP 5** (클릭 시 즉시 이동·비교)
  - [`src/valuation.ts`](src/valuation.ts): 자료가 있는 항목만 더하는 입지 참고 점수(등급 없음)
  - 권역(구) 배경 지표(`ScorerV3`, 동별 평균가, 12개월 추이, 7대 레이더, 13개 팩터)는 단지 상세에서 접이식으로 제공
- **순수 MapLibre 네이티브 3D 광역뷰 (`src/native3dLayers.ts`)**:
  - 78개 시군구 3D 육각 스코어 타워(`fill-extrusion`) + GTX-A/B/C 노선 + 17개 대표 랜드마크 바닥 헤일로
  - 6대 팩터 가중치 시뮬레이터(`기본 v3` / `ML 최적화` / `갭투자 중심` / `호재 중심`)

## 개발호재

- 원자료는 같은 사업이 지역·수집 때마다 반복됩니다(136행 → 12개 사업). `src/developments.ts` 가 사업 ID와 영향 지역으로 합칩니다.
- 상태·일정·출처는 [`src/developmentFacts.ts`](src/developmentFacts.ts) 에 원문과 대조한 것만 적습니다. 새 사업은 `출처 미확인` 으로 표시됩니다.
- 목록·검색·상세·지도는 모두 `MapUI.selectDevelopment(projectId, regionContext)` 하나로 선택합니다.
- GTX 노선은 역을 직선으로 이은 개략도입니다. 사업지 좌표가 없으면 영향 지역 경계만 표시하고 핀이나 거리는 만들지 않습니다.

## 점수와 빈 값

- [`src/scoreQuality.ts`](src/scoreQuality.ts) 가 지역 점수를 믿을 수 있는지 판정합니다. 계산일이 45일을 넘었거나, 개발호재를 고유 사업 수보다 많이 셌으면 원본 점수는 과거 값으로만 보여 주고 매수·매도 의견, 순위, 등급 필터, 가중치 실험을 모두 감춥니다. 한 지역이라도 걸리면 순위가 섞이므로 전체에 적용합니다. 점수를 앱에서 다시 계산하지 않습니다.
- 월간 시세가 45일을 넘었거나 없어도 점수를 쓰지 않습니다. 한 지역이라도 못 쓰면 모든 지역의 순위를 비웁니다.
- 지표 목록은 모든 줄이 지금 값이고 같은 달 자료일 때만 줄 세웁니다. 아니면 번호 없이 이름순이고 기준 달을 붙입니다.
- 지난 점수는 `과거 점수 기록 보기` 를 눌렀을 때만 계산일·출처·경고와 함께 이름순으로 보입니다.
- 원본 서버가 중복과 지역 코드를 고쳐 다시 계산하면 `snapshot.json` 의 `miscoded` 를 비우고 새 월간 값을 넣습니다. 그래야 의견이 돌아옵니다.
- 세대수·전세·층수·면적이 자료에 없으면(원자료의 0 포함) `null` 로 두고, 계산에서 뺀 항목을 화면에 적습니다.

### 월간 시세

서울 25개 구는 서울시 [실거래가](https://data.seoul.go.kr/dataList/OA-21275/S/1/datasetView.do)·[전월세가](https://data.seoul.go.kr/dataList/OA-21276/S/1/datasetView.do)(이용허락범위 제한 없음, 2026-12-24 받음)로 2025-12 ~ 2026-11 을 계산했습니다. 취소된 매매는 뺍니다. 원본과 겹치는 125개 구·월의 차이 중앙값은 매매 0.65%, 전세 0.39%, 건수 비율 1.000 입니다. 2026-11 은 신고 기한(계약 뒤 30일)이 남아 건수가 늘 수 있어 화면에 적습니다. 서울 밖은 원본 값(2025-05 ~ 2026-07)이며, 아래처럼 지역 이름을 바로잡았습니다.

```bash
node scripts/build-seoul-monthly.mjs asof=2026-12-24 last=2026-11 trades=<2025>,<2026> rents=<2025>,<2026>
```

**원본의 지역 코드 오류.** 원본 서버의 코드 표가 12곳에서 틀려 다른 시·구의 거래를 모았습니다. 예를 들어 화성시 값은 파주시(41480) 거래였습니다. 표는 [`scripts/data-rules.mjs`](scripts/data-rules.mjs) 의 `MISCODED` 에 있고, 법정동코드와 부동산원 월별 매매 건수로 확인했습니다(12곳 모두 옮긴 뒤가 더 맞음). 값은 실제 지역으로 옮겼습니다. 화성·양주·포천·여주·용인 처인·인천 연수는 옮길 값이 없어 비워 두고, 12곳의 과거 점수에는 다른 지역 거래로 계산했다고 적습니다. 서버의 실시간 월간 값도 이 지역에는 쓰지 않습니다.

**한국부동산원 통계.** 지역 상세에 [평균매매가격](https://www.reb.or.kr/r-one/portal/stat/easyStatPage/A_2024_00060.do)·전세가격(2026-11)과 [아파트 매매 건수](https://www.reb.or.kr/r-one/portal/stat/easyStatPage/A_2024_00554.do)(2026-10)를 따로 보여 줍니다. 표본조사라 실거래 평균과 정의가 다르므로 합치거나 잇지 않습니다. 가평·양평·연천과, 2026년에 나뉘거나 바뀐 인천 서구·동구는 평균가격이 없습니다.

```bash
node scripts/fetch-reb.mjs <폴더> from=2025-07 to=2026-11      # 인증키 없이 공개 통계표 네 개
node scripts/refresh-monthly.mjs reb=<폴더> asof=2026-12-25 dry  # 검사만. dry 를 빼면 저장
```

### 단지별 거래

서울 7,083곳 중 6,187곳은 서울시 공식 파일(2026-12-24 받음, 2024-01-01 부터, 취소 제외)로 새로 계산했습니다. 앞 기준일까지의 거래로 앞 값을 다시 만들어 보고 건수·마지막 거래·평균가·전세가 모두 맞는 곳만 바꿉니다. 896곳은 맞지 않아 앞 값을 두고 화면에 그렇게 적습니다. 이유별 수와 구별 기준일은 [`data/trades-report.json`](data/trades-report.json) 에 있습니다. 공식 파일에만 있는 이름 412개(5,265건)는 위치를 확인하지 않았으므로 넣지 않았습니다.

경기·인천은 2026-07 에 멈춰 있습니다. 자유롭게 쓸 수 있는 원천은 국토부 실거래가 공개시스템([3050988](https://www.data.go.kr/data/3050988/fileData.do))이지만, 그 사이트는 자동 수집을 금지하고 공공데이터포털 API 는 새 인증키가 필요합니다. 그래서 스크립트는 받지 않습니다. 사람이 사이트에서 아파트 매매·전월세 csv 를 2024-01-01 부터 받아 두면 같은 검사로 갱신합니다.

```bash
node scripts/refresh-trades.mjs seoulSales=<2024>,<2025>,<2026> seoulRents=<2024>,<2025>,<2026> asof=2026-12-24 report=data/trades-report.json dry
node scripts/refresh-trades.mjs molitSales=<csv>,… molitRents=<csv>,… regions="경기도 수원시 영통구,…" asof=<받은 날> dry
```

한 지역에서 맞는 단지가 70% 아래이거나, 기준일보다 뒤의 거래·칸이 밀린 줄이 있거나, 파일이 앞 자료보다 오래됐으면 멈추고 앞 파일을 그대로 둡니다. 저장은 다 쓴 뒤 이름을 바꾸는 방식이라 도중에 깨지지 않습니다.

### 점수를 다시 계산하기 전

```bash
node scripts/score-inputs.mjs asof=2026-12-25   # data/score-inputs.json
```

개발사업 136행을 사업 ID 12개로 합쳐 지역별 고유 사업을 내고, 지역마다 재계산을 막는 이유를 적습니다. 지금은 78곳 모두 막혀 있습니다. 거래 말고 다른 점수 요소의 새 자료가 없기 때문입니다. 이 단계는 점수를 만들지 않습니다.

### 점수 방식 검증

원본 점수는 과거 기록으로만 둡니다. 개발호재 136행은 17행짜리 고정 목록을 여덟 번 넣은 것이고, 원본의 백테스트는 점수 재료와 같은 값을 정답으로 써서 언제나 맞습니다.
[`scripts/holdout-score.py`](scripts/holdout-score.py) 는 서울 25개 구에서 각 시점 이전 거래만으로 점수의 거래 요소를 계산하고, 이후 같은 단지·면적의 가격 변화와 순위상관을 봅니다. 앞 60% 시점과 뒤 40% 시점을 나눕니다.

| 이후 기간 | 거래 요소 합: 앞 → 뒤 | 뒤 구간 범위 | 겹치지 않는 창 |
|---|---|---|---|
| 3개월 | +0.38 → +0.11 | -0.37 ~ +0.57 | 7개 |
| 6개월 | +0.61 → +0.27 | -0.35 ~ +0.58 | 3개 |

뒤 구간에서 부호가 바뀌고 기간도 짧아(공식 파일이 2024년부터) 검증됐다고 볼 수 없습니다. 그래서 새 순위를 만들지 않고, 참고 가격에서도 월평균 추세를 뺐습니다. 금리·수급·심리 등 나머지 요소는 과거 값이 없어 시험하지 못했습니다.

## 선택 단지

고른 단지는 `MapApp` 하나만 정하고(`onPicked`), 화면의 `선택 단지` 단추는 그것을 받아 그립니다([`src/pickedPlace.ts`](src/pickedPlace.ts)).

- 표식·이름은 확정된 위치에만 놓습니다. 확정 좌표가 OpenStreetMap 건물 안이면 그 건물 한 동만 분홍으로 칠합니다. 단지 경계는 자료가 없어 그리지 않고, 타일 끝에서 잘린 윤곽도 쓰지 않습니다.
- 지도는 위치가 확정된 뒤에만 움직입니다. 확인하지 못하면 단추를 끄고 이유를 적으며, 추정 좌표나 동네 가운데로 가지 않습니다.
- 지도를 옮기거나 돌리고, 빈 곳을 누르고, 상세 창을 접어도 선택은 남습니다. 단추나 `Alt+S` 로 돌아옵니다. 다른 단지·지역·호재·동을 고르거나 ✕, Esc 를 누르면 바뀌거나 풀립니다.

## 로드뷰

[`src/roadview.ts`](src/roadview.ts). 카카오 로드뷰는 여섯 면 중 하나만 못 받아도 회색으로 남고 알리지 않습니다. 그래서 여섯 면이 실제로 다 그려졌을 때만 `360°` 로 적습니다. 단지를 빠르게 바꾸면 마지막 단지만 요청하고, 앞 요청의 늦은 답은 버립니다. 면을 8초 안에 못 받으면 한 번 더 시도하고, 그래도 안 되면 `사용 불가` 와 `다시 시도` 를 보여 줍니다.

## 자료 받기

- [`src/dataset.ts`](src/dataset.ts) 가 묶음 자료를 받습니다. 빌드할 때 잰 바이트 수와 형식이 맞는 것만 쓰고, 끊기거나 덜 오면 약 0.4·1.2·3초 간격으로 네 번까지만 시도합니다. 끝내 안 되면 이유와 `다시 시도` 를 보여 줍니다.
- 배경 지도 양식·타일 목록·끊긴 타일도 세 번까지 다시 받고, 안 되면 지도 위에 알립니다.
- 자료 파일을 바꾸면 크기는 다음 빌드에서 저절로 맞춰집니다.

## 청약

[`src/subscriptions.ts`](src/subscriptions.ts). 주택관리번호 + 공고번호 + 주택형 + 구분(일반/잔여세대) + 사전·사후가 모두 같을 때만 결과를 잇습니다. 발표된 0과 발표 안 됨은 다른 값입니다. 분양 최고가는 공고에 적힌 금액이며 시세가 아닙니다.

| 자료 | 기준일 | 한계 |
|---|---|---|
| [APT 분양정보](https://www.data.go.kr/data/15101046/fileData.do)·[주택형별 분양정보](https://www.data.go.kr/data/15101047/fileData.do) | 2025-11-28 | 그 뒤 공고 없음 |
| [APT 경쟁률](https://www.data.go.kr/data/15101048/fileData.do) (일반공급) | 2026-10-22 | 공고 791건 중 231건은 위 공고 파일에 없어 번호만 표시. 2024년 이후 공고 615건 중 55건은 결과 없음 |
| [APT 잔여세대 경쟁률](https://www.data.go.kr/data/15128190/fileData.do) | 2026-08-18 | 단지 이름·지역 없음, 위 공고와 같은 번호 없음 |
| [청약접수 경쟁률 API](https://www.data.go.kr/data/15098905/openapi.do) | 쓰지 않음 | 인증키 필요. 위 연간 파일로 대신하며 2026-10-22 뒤 결과는 없음 |

```bash
node scripts/build-subscriptions.mjs notices=<csv>@2025-11-28 types=<csv>@2025-11-28 results=<csv>@2026-10-22 remainders=<csv>@2026-08-18 from=2024
```

## 3D 건물

[`src/buildings.ts`](src/buildings.ts). 타일의 `render_height` 는 기록된 높이, 없으면 층수×3.66m, 그것도 없으면 5m 입니다. 앞의 둘은 구분할 수 없어 모두 추정으로 적고, 5m 는 기록 없음으로 봅니다. 13단계 이하 타일에는 높이가 없어 바닥 모양만 그립니다. 창문·외벽색은 자료가 없어 그리지 않으며, 확정된 단지 둘레 250m 의 가로선은 약 3m 간격 참고선입니다.

## 단지 위치 확정

`sudogwon-apts.json` 의 좌표는 추정값이라 핀·점수·로드뷰의 근거로 쓰지 않습니다.

1. `public/data/apt-addresses.json` 에서 공식 주소를 찾습니다. 시군구·법정동과 건축년도가 같고, 공식 단지 하나로 정해지는 곳만 들어 있습니다. 규칙은 [`scripts/address-rules.mjs`](scripts/address-rules.mjs) 에 있습니다.
   - 이름이 같으면 그대로 씁니다. 준공 직후라 지번이 `가-`, `BL-` 인 행은 도로명만 씁니다.
   - 같은 이름이 여러 지번이면 단지코드의 동수·세대수가 후보의 합과 같을 때(필지를 모두 남김), 또는 그 이름의 실제 거래 지번이 하나일 때만 정합니다. **건축년도만으로는 고르지 않습니다.** 앱의 한 줄은 이름·동으로 묶인 거래라 여러 단지가 섞인 경우가 있습니다.
   - 표기만 다른 이름은 낱말이 같을 때만 잇습니다. 단지 번호 없는 마을 이름은 시청 자료도 같은 지번일 때만 씁니다.
   - 규칙으로 안 되는 이름은 [`scripts/address-aliases.json`](scripts/address-aliases.json) 에 식별번호·근거·출처를 적습니다.
2. 서울은 검증을 통과한 서울시 공식 좌표가 있으면 그대로 씁니다(지도 검색 없음).
3. 좌표가 없으면 지번·도로명을 카카오 주소 검색(실패하면 OpenStreetMap)으로 바꾸고, 돌아온 주소가 같고 시군구 경계 안일 때만 확정합니다.
4. 공식 자료에 없는 단지만 이름으로 찾습니다. 같은 동에 같은 이름이 여러 곳이면 찾지 않고 이유를 보여 줍니다.

지도 검색으로 얻은 좌표는 저장소에 넣지 않고 각 브라우저에 30일만 보관합니다.

| 자료 | 쓰는 것 | 이용조건 |
|---|---|---|
| [한국부동산원 단지 식별정보](https://www.data.go.kr/data/15106861/fileData.do) | 전국 단지명·지번·도로명 | 제한 없음 |
| [서울시 공동주택 아파트 정보](https://data.seoul.go.kr/dataList/OA-15818/S/1/datasetView.do) | 서울 좌표, 신축 주소 | 제한 없음 |
| [인천 부평구](https://www.data.go.kr/data/3078697/fileData.do)·[서해구](https://www.data.go.kr/data/3078100/fileData.do) 아파트 현황 | 빠진 단지 주소 | 제한 없음 |
| [서울시 부동산 실거래가](https://data.seoul.go.kr/dataList/OA-21275/S/1/datasetView.do) | 이름별 실제 거래 지번 | 제한 없음 |
| [고양](https://www.data.go.kr/data/3079630/fileData.do)·[성남](https://www.data.go.kr/data/15000796/fileData.do)·[수원](https://www.data.go.kr/data/15068914/fileData.do)·[의왕](https://www.data.go.kr/data/15086115/fileData.do) 공동주택 현황 | 이름 대조, 빠진 단지 지번 | 제한 없음 |

[경기도 공동주택 현황](https://www.data.go.kr/data/15061512/fileData.do)은 제4유형(상업적 이용금지·변경금지)이라 쓰지 않습니다. 부동산원 자료의 필지고유번호는 부번이 늘 0000 이라 지번은 주소에서 읽습니다.

```bash
node scripts/build-addresses.mjs reb=<csv>@2026-08-31 seoul=<csv>@2026-12-24 bupyeong=<csv>@2026-02-01 seohae=<csv>@2026-02-13 \
  goyang=<csv>@2024-12-27 seongnam=<csv>@2026-07-01 suwon=<csv>@2026-09-15 uiwang=<csv>@2025-05-30 trades=<2024>,<2025>,<2026>@2026-12-24
```

## 시험

```bash
npm test                          # 단위 시험
npm run build && npm run test:ui  # Chrome 하나로 화면 시험 (ONLY=이름일부)
RUNS=3 node tests/perf/measure.mjs 전=이전/dist 후=dist   # 성능 비교
RUNS=3 node tests/perf/select.mjs 전=이전/dist 후=dist    # 단지 선택·이동·닫기 비용 (MOBILE=1)
SHOTS=폴더 PICK=은마/대치동 node tests/perf/scenes.mjs 전=이전/dist 후=dist   # 3D 장면 화면·성능 비교 (MOBILE=1)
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
