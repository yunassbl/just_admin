# 내 서비스로 바꾸기

앱 이름과 문구부터 바꾸면 기존 화면을 살펴보면서 내 서비스에 필요한 기능을 고를 수 있어요. 아래 순서에서 필요한 단계부터 적용해요.

## 1. 앱 이름과 로고 바꾸기

[`src/config/app.ts`](../src/config/app.ts)의 `branding`에 로그인과 메뉴 위의 이름, 로고에 표시할 글자, 사이드바 아래의 저작권 문구를 모아 뒀어요.

```ts
export const branding = {
  name: '주문 도구',
  mark: 'OD',
  copyright: '© 2026 Example',
} as const;
```

이름을 바꾼 뒤에는 처음 접속할 때의 탭 제목과 공유 문구도 [`index.html`](../index.html)에서 바꿔요. 브라우저 탭의 작은 아이콘은 [`public/favicon.svg`](../public/favicon.svg), 설치용 앱 이름과 아이콘은 [`public/manifest.json`](../public/manifest.json)에서 바꿀 수 있어요.

## 2. 메뉴와 화면 문구 바꾸기

[`src/config/labels.ts`](../src/config/labels.ts)의 `labels`에 기본 메뉴 이름과 공용 버튼 문구가 있어요. 예를 들어 메뉴명1을 주문 관리로 쓰려면 `labels.items` 값을 `'주문 관리'`로 바꿔요. 경로 설정이 같은 값을 읽어서 메뉴와 화면 제목에 반영해요.

현황 메뉴와 그래프의 문구는 [`analyticsLabels.ts`](../src/config/analyticsLabels.ts)에 있어요. 상세 문구는 [`src/features/`](../src/features/)에서 관련 화면이나 그 폴더의 문구 파일을 찾아 바꿔요.

## 3. 새 메뉴와 화면 추가하기

경로 설정은 화면의 URL, 제목, 권한과 메뉴 위치를 정해요. 예를 들어 **운영 보고서** 화면을 추가하려면 다음 순서로 연결해요.

1. `src/features/reports/ReportsPage.tsx`에 `ReportsPage` 화면을 만들어요. 기존 화면처럼 [`PageHeading`](../src/shared/ui/PageHeading.tsx)을 쓸 수 있어요.
2. `labels`에 `reports: '운영 보고서'`를 추가해요.
3. [`src/config/permissions.ts`](../src/config/permissions.ts)의 `PERMISSIONS` 목록에 `'reports.view'`를 추가해요. 최고관리자는 새 권한을 자동으로 받아요. 관리자도 `grants.admin`의 제외 목록에 없는 새 권한을 자동으로 받아요. 관리자에게 이 권한을 주지 않으려면 제외 목록에 넣고, 취급자에게도 주려면 `grants.manager`에 넣어요.
4. [`src/config/routes.ts`](../src/config/routes.ts)의 `routes` 배열에 아래 예시를 추가해요.

```ts
{
  kind: 'screen',
  id: 'reports',
  path: '/reports',
  exact: true,
  title: labels.reports,
  permission: 'reports.view',
  menu: { order: 11, group: '보고서', icon: 'chart' },
}
```

5. [`src/app/AppRoutes.tsx`](../src/app/AppRoutes.tsx)에서 `ReportsPage`를 가져오고 `screens`에 `reports: () => <ReportsPage />`를 추가해요.

`menu.order`는 표시 순서고, `menu.group`은 화면에서 함께 묶을 이름이에요. `menu.icon`에는 [`MenuIcon.tsx`](../src/app/MenuIcon.tsx)에 있는 이름을 써요. 새 아이콘이 필요하면 같은 파일에 24×24 좌표 기준의 SVG 경로를 추가해요.
경로와 권한을 추가했으면 [경로 테스트](../src/config/routes.test.ts)와 [권한 테스트](../src/config/permissions.test.ts)에서 메뉴 순서와 역할별 기대값을 맞춰요.

## 4. 필요 없는 메뉴 빼기

사이드바에서만 메뉴를 감추려면 경로 정의의 `menu` 항목을 빼요. URL과 화면도 빼려면 `routes`에서 경로 정의를 지우고 `AppRoutes`의 `screens` 항목과 화면 import를 같이 정리해요.

해당 화면으로 이동하는 링크, 전용 데모 API와 데이터가 있다면 함께 살펴봐요. 예를 들어 대시보드를 빼는 경우 `/`의 이동 대상과 로그인 뒤 기본 주소도 새 첫 화면으로 연결해요. 경로를 정리한 뒤 각 역할로 로그인해 메뉴와 바로가기를 확인해요.

## 5. 데이터와 API 바꾸기

API 계약은 화면과 서버가 요청과 응답의 형식에 대해 지키는 약속이에요. [`src/api/contracts.ts`](../src/api/contracts.ts)에서 형식을 먼저 정하면 데모 화면과 실제 서버가 같은 데이터를 사용할 수 있어요.

1. 필요한 응답 타입을 계약 파일에 추가해요. 목록이면 기존 목록 응답의 페이지 정보 형식을 참고해요.
2. [`src/api/client.ts`](../src/api/client.ts)의 공용 클라이언트로 화면에서 요청해요.
3. [`src/demo/api.ts`](../src/demo/api.ts)의 `createDemoApi`에 같은 엔드포인트와 응답을 추가해요. 해당 요청에 필요한 권한도 여기서 확인해요.
4. [`src/demo/seed.ts`](../src/demo/seed.ts)에 첫 실행 때 보여줄 예시 데이터를 넣어요. 이미 열어 본 브라우저에서는 **설정 → 데모 데이터 → 데모 초기화**를 실행하면 새 초기 데이터로 바뀌어요.
5. 실제 서버는 같은 계약을 구현하고 요청마다 사용자와 대상 데이터의 권한을 검사해요. [실행 및 API 안내](runtime.md)를 따라 API 모드로 연결해요.

## 6. 색과 테마 바꾸기

색 토큰은 버튼이나 배경처럼 용도가 같은 색을 한 이름으로 관리하는 CSS 변수예요. [`src/styles/tokens.css`](../src/styles/tokens.css)에서 기본 색과 어두운 테마 색을 바꿔요. 첫 화면이 뜨기 전에 쓰는 색도 [테마 안내](themes.md)를 따라 맞춰요.

그래프 색은 [`analytics-chart.css`](../src/features/analytics/analytics-chart.css)의 `--ja-chart-1`부터 `--ja-chart-4`에 있어요. 팔레트를 바꾸면 라이트·다크에서 글자 대비와 그래프 범례가 구분되는지 확인해요.

## 7. 바꾼 뒤 확인하기

명령 한 번으로 타입, 코드 규칙, 서식과 테스트를 확인할 수 있어요.

```sh
npm run check
npm run build
npm run preview
```

브라우저에서 로그인을 해 보고, 새 메뉴가 권한에 맞게 보이는지와 URL을 복사해 다시 열 수 있는지 확인해요. 다른 경로에 올릴 계획이라면 [배포 안내](runtime.md)대로 같은 경로에서 미리 확인해요.
