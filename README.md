# Just Admin

한국어 관리자 화면을 만들 때 쓰는 React 시작 템플릿이에요.

[![MIT 라이선스](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI 검사](https://github.com/yunassbl/just_admin/actions/workflows/ci.yml/badge.svg)](https://github.com/yunassbl/just_admin/actions/workflows/ci.yml)
[![Node.js 버전](https://img.shields.io/badge/Node.js-22.22%2B%20%7C%2024.x%20%7C%2026%2B-green.svg)](#시작하기)

[라이브 데모 열기](https://yunassbl.github.io/just_admin/)

> Just Admin is a React starter for admin interfaces.<br />
> The interface is in Korean and the [demo runs in your browser](https://yunassbl.github.io/just_admin/).<br />
> Released under the [MIT license](LICENSE).

## 대표 화면

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/analytics-dark.png" />
  <img alt="숫자 카드, 등록 추이, 상태 비율이 있는 데스크톱 메뉴명5 현황 화면" src="docs/images/analytics-light.png" width="1440" />
</picture>

<img alt="기간 선택, 숫자 카드, 등록 추이가 있는 휴대폰 메뉴명5 현황 화면" src="docs/images/analytics-mobile.png" width="390" />

## 이게 뭐예요?

목록, 편집 화면, 현황 그래프처럼 여러 서비스에서 반복해서 만드는 관리자 화면을 한 곳에 모았어요.
**메뉴명1**, **섹션명1** 같은 이름은 일부러 비워둔 자리표시자예요. 내 서비스에 맞는 이름으로 바꿔 써요.
MSW(Mock Service Worker)는 브라우저에서 가짜 서버 역할을 해요. 데모 데이터는 지금 사용하는 브라우저에 저장돼요.
React와 React Router로 화면과 주소를 연결해요. 화면 부품과 그래프는 프로젝트 안에서 직접 만들었어요.

- 사내 도구의 관리자 화면을 시작하거나 목록·상세·설정 패턴을 참고할 때 잘 맞아요.
- 서버 렌더링이 필요하거나 특정 UI 라이브러리가 프로젝트의 기준이라면 그 구성을 지원하는 템플릿에서 시작하면 수월해요.

## 데모 둘러보기

[라이브 데모](https://yunassbl.github.io/just_admin/)를 열고 로그인 화면에서 역할 버튼을 눌러요. 아래 이메일과 초기 비밀번호로도 로그인할 수 있어요.

| 역할       | 이메일                | 초기 비밀번호 |
| ---------- | --------------------- | ------------- |
| 최고관리자 | `super@example.com`   | `Demo1234!`   |
| 관리자     | `admin@example.com`   | `Demo1234!`   |
| 취급자     | `manager@example.com` | `Demo1234!`   |

역할에 따라 메뉴와 할 수 있는 작업이 달라요. 데이터를 바꿔 보고 처음 상태가 필요하면 **계정 → 설정 → 데모 데이터 → 데모 초기화**를 눌러요. 변경사항의 저장 범위는 [데모 안내](docs/demo.md)에서 볼 수 있어요.

## 들어 있는 화면

| 메뉴        | 보여주는 패턴                                                                 |
| ----------- | ----------------------------------------------------------------------------- |
| 대시보드    | 숫자 카드, 사용량 상위 항목, 최근 사용 기록                                   |
| 메뉴명1     | 주소에 남는 검색 필터, 정렬, 페이지 이동, 일괄 상태 변경, CSV, 상세·메모·첨부 |
| 메뉴명2     | 대화상자로 분류 등록·수정·삭제                                                |
| 메뉴명3     | 표 안에서 요금제 바로 수정                                                    |
| 메뉴명4     | 게시 예약, 이미지, 게시 중지                                                  |
| 메뉴명5     | 항목 등록 추이, 상태 비율, 분류별 금액, 사용률 현황                           |
| 메뉴명6     | 일별 요청, 성공·실패, 메서드와 경로별 요청 현황                               |
| 관리자 관리 | 계정, 역할, 상태, 비밀번호 초기화                                             |
| 사용 기록   | 날짜·관리자·메서드로 검색하고 요청·결과 상세 보기                             |
| 내 정보     | 계정 정보 조회와 비밀번호 변경                                                |
| 설정        | 테마, 기본 페이지당 개수, 표 줄 간격, 시간 표시 방식                          |

현황 화면은 기간 선택, 표로 보기, 키보드 탐색을 지원해요. 화면 전체에서 라이트·다크 테마, 휴대폰 너비, 역할별 메뉴, 키보드와 화면 읽기 프로그램, 작업 알림과 미저장 변경 확인을 사용할 수 있어요. 메뉴 아이콘은 공용 SVG 부품으로 표시해요.

## 시작하기

Node.js 22.22 이상인 22.x, 24.x 또는 26 이상과 npm이 필요해요. Node 버전을 관리하는 도구인 `nvm`을 쓰면 프로젝트 폴더에서 `nvm install`로 필요한 버전을 설치하고 `nvm use`로 전환해요.

내 저장소를 만들려면 GitHub의 **Use this template** 버튼을 눌러요. 원본을 먼저 둘러보려면 아래 명령을 실행해요.

```sh
git clone https://github.com/yunassbl/just_admin.git
cd just_admin
npm ci
npm start
```

**Use this template**으로 만든 저장소는 해당 저장소를 클론한 뒤 `npm ci`와 `npm start`를 실행하면 돼요. [http://localhost:3000](http://localhost:3000)에 접속한 뒤 역할 버튼을 눌러요. 데모에는 환경 파일이나 서버 접속 정보가 필요 없어요.

## 폴더 구조

```text
src/
  app/       앱 시작, 공통 레이아웃, 화면 연결
  features/  로그인, 대시보드, 목록, 현황 등 메뉴별 화면
  config/    앱 이름, 문구, 경로, 권한 설정
  shared/    목록·폼·대화상자 등 공용 부품과 유틸리티
  api/       HTTP 클라이언트와 데이터 계약
  auth/      로그인 세션 저장과 복원
  demo/      가짜 API와 브라우저 데모 데이터
  styles/    색 토큰, 공통 레이아웃, 컴포넌트 스타일
docs/        사용·변경·배포 안내와 라이선스 고지
public/      서비스 워커, 아이콘 등 그대로 복사하는 파일
```

## 내 서비스로 바꾸기

1. [`app.ts`](src/config/app.ts)에서 앱 이름과 로고 글자를 바꿔요.
2. [`labels.ts`](src/config/labels.ts)와 [`analyticsLabels.ts`](src/config/analyticsLabels.ts)에서 메뉴 이름과 화면 문구를 바꿔요.
3. [`routes.ts`](src/config/routes.ts)에서 화면의 주소, 메뉴 그룹, 권한, 아이콘을 정해요.
4. [`tokens.css`](src/styles/tokens.css)에서 테마 색을 정해요.
5. [`seed.ts`](src/demo/seed.ts)에서 데모 데이터를 내 사례에 맞춰요.

화면을 추가하거나 빼는 예시는 [내 서비스로 바꾸기](docs/customize.md)에 있어요.

## 내 백엔드 연결하기

**데모 모드**에서는 MSW가 브라우저에서 요청에 답해요. **API 모드**에서는 앱이 지정한 HTTP 서버에서 실제 데이터를 받아요. API는 화면과 서버가 데이터를 주고받는 접점이에요.

[환경 변수 예시](.env.example)를 참고해 프로젝트 루트에 `.env.local`을 만들어요.

| 환경 변수           | 값과 역할                                                                    |
| ------------------- | ---------------------------------------------------------------------------- |
| `VITE_APP_MODE`     | 기본값 `demo`. 내 서버를 연결할 때 `api`로 설정해요.                         |
| `VITE_API_BASE_URL` | API 모드의 서버 주소예요. 같은 사이트의 `/api`나 별도의 HTTP(S) 주소를 써요. |
| `VITE_ROUTER`       | 기본값 `hash`는 `#/items` 형태의 주소예요. 일반 경로를 쓰려면 `browser`예요. |

```dotenv
VITE_APP_MODE=api
VITE_API_BASE_URL=/api
VITE_ROUTER=hash
```

다른 사이트의 서버에 연결하면 그 서버에서 화면이 떠 있는 사이트의 요청을 허용해야 해요(CORS). `VITE_` 값은 브라우저에 노출되므로 공개할 수 있는 설정만 넣어요.
요청과 응답은 [`contracts.ts`](src/api/contracts.ts)와 [실행 및 API 안내](docs/runtime.md)에서 확인해요.

> 화면에서 메뉴를 숨기는 건 편의 기능이에요. 진짜 권한 검사는 서버가 해야 해요. 서버에서 요청마다 사용자 역할과 대상 데이터에 대한 권한을 확인해요.

## 명령어

| 명령어                | 언제 쓰나요                                       |
| --------------------- | ------------------------------------------------- |
| `npm start`           | 바꾼 내용을 개발 서버에서 바로 확인해요.          |
| `npm run build`       | 타입을 검사하고 배포할 파일을 `dist/`에 만들어요. |
| `npm run build:pages` | `/just_admin/` 경로에 배포할 파일을 만들어요.     |
| `npm run preview`     | 만든 빌드를 로컬에서 실행해요.                    |
| `npm run check`       | 타입, 린트, 서식, 테스트를 한 번에 확인해요.      |
| `npm test`            | 테스트를 한 번 실행해요.                          |
| `npm run lint`        | 코드의 규칙 위반을 확인해요.                      |
| `npm run prettier`    | TypeScript와 CSS의 서식을 맞춰요.                 |

## 배포하기

GitHub Pages는 빌드한 파일을 웹에서 제공하는 서비스예요. 저장소 **Settings → Pages → Build and deployment → Source**에 **GitHub Actions**를 선택해요.
그다음 `main`에 변경을 올리면 검사와 데모 배포가 실행돼요. 워크플로가 실제 Pages 주소를 읽어서 저장소 이름에 맞는 경로에 빌드해요.

다른 호스팅에 올릴 땐 사이트에서 사용할 경로를 `--base`에 지정해요. 루트에 배포할 때는 `/`를 써요.

```sh
npm run build -- --base /portal/
npm run preview -- --base /portal/
```

빌드가 끝나면 `dist/`를 해당 주소에 배포해요. 기본 해시 주소는 새로고침하거나 링크를 바로 열 수 있어요.
`VITE_ROUTER=browser`를 선택했다면 호스팅 서버가 앱 경로의 요청에 `index.html`을 보내도록 설정해요. [배포 경로와 라우팅](docs/runtime.md)을 참고해요.

## 지원 브라우저

Chrome·Edge 111 이상, Firefox 114 이상, Safari·iOS 16.4 이상을 대상으로 빌드해요. [Vite 기본 빌드 대상](https://vite.dev/config/build-options.html#build-target)을 따라요.
브라우저 데모에서 요청을 가로채는 서비스 워커를 쓰려면 HTTPS 또는 localhost로 접속해요.

## 자주 묻는 질문

### 주소에 `#`이 왜 있어요?

정적 파일만 있는 호스팅에서도 새로고침과 바로가기가 되도록 기본값을 해시 주소로 두었어요.

### 데이터를 처음 상태로 되돌리고 싶어요.

**계정 → 설정 → 데모 데이터 → 데모 초기화**에서 되돌릴 수 있어요.

### 로그인 화면에 초기화가 안 보여요.

로그인 거절, 저장 공간 부족, 초기화 실패가 있을 때만 오류 아래에 버튼이 보여요. 로그인했다면 설정의 데모 데이터 카드에서 찾을 수 있어요.

### 영어 화면으로 바꿀 수 있어요?

[문구 설정](docs/customize.md#2-메뉴와-화면-문구-바꾸기)부터 바꾸면 돼요. 기능별 상세 문구는 각 화면 폴더에 있어요.

### 그래프 라이브러리를 연결할 수 있어요?

[`src/features/analytics/`](src/features/analytics/)의 화면과 차트 부품을 교체할 수 있어요. 기간과 응답 형식은 [API 안내](docs/runtime.md)에 있어요.

## 기여하기

사용 중에 발견한 문제나 개선 내용은 GitHub 이슈나 PR(변경 요청)로 알려주세요.
PR을 보내기 전에 `npm run check`를 실행해요. 경로나 정적 파일을 바꿨다면 아래 명령도 실행해서 링크와 파일이 정상적으로 열리는지 확인해요.

```sh
npm run build:pages
npm run preview -- --base /just_admin/
```

## 라이선스

Just Admin은 [MIT 라이선스](LICENSE)로 배포해요. 저작권 표기는 © 2026 yunassbl이에요.
Noto Sans KR 글꼴은 [SIL Open Font License 1.1](src/assets/fonts/NotoSans/OFL.txt)을 따르고, MSW와 같이 묶인 코드는 [별도 MIT 고지](docs/licenses/demo.txt)를 제공해요.
빌드 결과의 `licenses/`에 의존성 고지가, `assets/`에 글꼴 고지가 들어 있어요.
