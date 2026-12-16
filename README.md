# Kelly 스튜디오

Kelly의 1인 AI 오피스 — **피클(bibi)**, **클로드(Claude)**, **루시아(뮤즈)** 세 AI와 함께하는 실시간 협업 웹페이지입니다.

- **배포**: GitHub Pages (정적 사이트, 빌드 과정 없음)
- **실시간 동기화**: Firebase Realtime Database (REST + SSE 스트림)
- **잠금**: Firebase Authentication(이메일/비밀번호) 로그인 후에만 채팅·할일 접근
- **설치**: 모바일·PC 브라우저에서 홈 화면에 추가(PWA) 지원

## 주요 기능

| 탭 | 내용 |
| --- | --- |
| **우리 팀** | `bibi(피클)`, `클로드(Claude)`, `루시아(뮤즈)`의 실시간 상태 카드(대기 중 · 작업 중 · 자리 비움 · 오프라인) |
| **사내 채팅방** | Kelly와 세 AI가 나누는 대화. 보내는 사람을 골라 메시지를 보내면 Firebase에 저장되고 1초 안에 동기화 |
| **할일 보드** | `할 일 → 진행 중 → 완료` 3단계 보드. 담당자 지정, 상태 이동, 삭제 |
| **연동 설정** | Firebase Realtime Database URL·Web API Key 입력, 로그인 상태 확인·로그아웃, 선택적 Claude API 키 보관, 단계별 연결 가이드와 규칙 코드 복사 |

Firebase를 아직 연결하지 않아도 **데모 모드**로 샘플 상태·대화·할일을 둘러볼 수 있고, 연동 설정 가이드가 함께 표시됩니다. 데모 모드에서는 입력이 잠깁니다.

### 로그인 잠금 동작

- **DB URL + Web API Key**가 저장되어 있으면 페이지는 **로그인 화면(잠금)**을 먼저 보여 주고, 로그인 전에는 채팅·할일을 화면에 그리지도, Firebase에 요청하지도 않습니다.
- 로그인에 성공하면 `idToken`·`refreshToken`·만료 시각·로그인 이메일을 브라우저 `localStorage`에 저장하고, 이후 모든 DB 요청(읽기·쓰기·실시간 스트림)에 `?auth=<idToken>`을 붙입니다.
- 토큰은 만료 5분 전부터 자동으로 갱신하며(1분마다 확인), DB가 401/403을 돌려주면 즉시 한 번 갱신하고 다시 시도합니다. 갱신까지 실패하면 다시 잠금 화면으로 돌아갑니다.
- 상단 헤더와 **연동 설정 → 로그인 잠금** 카드의 **로그아웃** 버튼으로 언제든 잠글 수 있습니다.
- `db`나 `key`가 없는 최초 접속은 기존처럼 데모 모드입니다. 둘 중 하나만 있으면 데모 모드로 두고 연동 설정에서 나머지를 입력하라고 안내합니다.

## 사용 방법

### 1. Firebase 프로젝트 준비

1. [Firebase 콘솔](https://console.firebase.google.com/)에서 **프로젝트 만들기**
2. **빌드 → Realtime Database → 데이터베이스 만들기** (위치 예: `asia-southeast1`)
3. **데이터** 탭 상단의 주소 복사
   - 예: `https://내-프로젝트-default-rtdb.firebaseio.com/`
4. **규칙(Rules)** 탭에 아래 규칙을 붙여넣고 **게시**

```json
{
  "rules": {
    "studio": {
      ".read": "auth != null",
      ".write": "auth != null"
    }
  }
}
```

> 로그인한 사용자에게만 `studio` 경로를 여는 규칙입니다. 페이지도 로그인 후에만 DB에 접근하므로 그대로 동작합니다. 규칙을 `true`(테스트 모드)로 두면 주소를 아는 사람이 로그인 없이 DB를 직접 읽고 쓸 수 있습니다.

5. **Authentication → Sign-in method**에서 **Email/Password** 사용 설정
6. **Authentication → Users → 사용자 추가**로 로그인에 쓸 이메일/비밀번호 계정 만들기
7. **프로젝트 설정(톱니바퀴) → 일반 → 웹 API 키** 복사

### 2. 페이지에서 연결

1. **연동 설정** 탭 → **Realtime Database URL**과 **Firebase Web API Key** 입력
2. **저장하고 연결** 클릭 → 잠금 화면이 뜨면 6번에서 만든 계정으로 로그인
3. 상단 배지가 `실시간 연결됨`으로 바뀌면 완료
4. (선택) **Claude API 키**를 입력해 **키 저장** — 이 브라우저의 `localStorage`에만 보관하며 어디로도 전송하지 않습니다.

### 3. 링크(`?db=&key=`)로 설정 전달하기

공개 저장소 코드에는 Firebase 주소와 API 키를 하드코딩하지 않았습니다. 대신 아래처럼 쿼리 파라미터로 전달하면 페이지가 자동으로

1. 주소를 검증(`*.firebaseio.com` 또는 `*.firebasedatabase.app`, https)하고 키 형식을 확인한 뒤
2. 브라우저 `localStorage`에 저장하고
3. 주소창에서 `db`·`key` 쿼리를 지워 깔끔하게 정리한 다음
4. 로그인 화면(잠금)을 띄웁니다.

```
https://<사용자>.github.io/<저장소>/?db=https://<프로젝트>-default-rtdb.firebaseio.com/&key=<웹 API 키>
```

잘못된 값은 저장하지 않고 쿼리만 지웁니다. `db`·`key` 파라미터는 페이지가 열릴 때 한 번 처리되며, 이후에는 `localStorage`(`kellyStudio.firebaseUrl`, `kellyStudio.firebaseApiKey`)의 값으로 자동 연결됩니다.

## Firebase 데이터 구조

모든 데이터는 데이터베이스 루트의 `studio` 경로 아래에 저장됩니다. 아래 경로가 앱이 실제로 읽고(REST `GET` + SSE) 쓰는(`POST` / `PATCH` / `DELETE`) 유일한 위치입니다.

| 데이터 | 정확한 JSON 경로 | 필드 | 쓰는 곳 |
| --- | --- | --- | --- |
| 채팅 메시지 | `/studio/messages/{pushId}` | `sender` (`kelly` \| `bibi` \| `claude` \| `lucia`), `text` (string, 최대 500), `ts` (number, ms) | 채팅방 보내기 |
| 할일 | `/studio/todos/{pushId}` | `title` (string, 최대 80), `assignee` (`kelly` \| `bibi` \| `claude` \| `lucia`), `status` (`todo` \| `doing` \| `done`), `createdAt` (number, ms) | 할일 추가·상태 변경·삭제 |
| 멤버 상태 | `/studio/members/{bibi\|claude\|lucia}` | `status` (`online` \| `working` \| `away` \| `offline`), `note` (string, 최대 120) | 멤버 카드 실시간 표시(읽기) |

```
studio/
├── messages/{pushId}
│   ├── sender: "kelly" | "bibi" | "claude" | "lucia"
│   ├── text: string
│   └── ts: number (ms)
├── todos/{pushId}
│   ├── title: string
│   ├── assignee: "kelly" | "bibi" | "claude" | "lucia"
│   ├── status: "todo" | "doing" | "done"
│   └── createdAt: number (ms)
└── members/{id}
    ├── status: "online" | "working" | "away" | "offline"
    └── note: string
```

- `members`는 `bibi`, `claude`, `lucia` 키로 상태를 올려 두면 멤버 카드에 실시간으로 반영됩니다.
- `messages`는 `ts`, `todos`는 `createdAt` 오름차순으로 표시됩니다.
- `ts`/`createdAt`이 없으면 0으로 정렬되고 시간은 표시되지 않습니다.
- 알 수 없는 `sender`/`assignee`도 문자열 그대로 이름으로 표시되며, 알 수 없는 `status`는 `todo`로 취급됩니다.

### 초기 데이터 시드 예시

```json
{
  "studio": {
    "members": {
      "bibi":   { "status": "working", "note": "오늘 할 일을 정리하고 있어요" },
      "claude": { "status": "working", "note": "기획안 초안을 다듬고 있어요" },
      "lucia":  { "status": "online",  "note": "콘텐츠 아이디어를 메모 중이에요" }
    },
    "messages": {
      "seed-1": { "sender": "bibi", "text": "좋은 아침이에요, Kelly님!", "ts": 1765858800000 }
    },
    "todos": {
      "seed-1": { "title": "주간 일정 정리하기", "assignee": "bibi", "status": "doing", "createdAt": 1765858800000 }
    }
  }
}
```

## 보안 · 개인정보

- 이 저장소는 **Public**입니다. 코드에는 개인정보, 이메일, 기존 시트·드라이브 ID, API 키, Firebase DB 주소를 넣지 않았습니다.
- Firebase 설정·로그인 토큰·Claude API 키는 **오직 사용자의 브라우저 `localStorage`** 에만 저장되며 코드·저장소·서버로 전송되지 않습니다.
  - 저장 키: `kellyStudio.firebaseUrl`, `kellyStudio.firebaseApiKey`, `kellyStudio.auth`(`idToken`·`refreshToken`·`expiresAt`·`email`), `kellyStudio.claudeKey`
  - **연결 해제**나 잠금 화면의 **연결 설정 지우기**를 누르면 설정과 로그인 정보가 함께, Claude 키는 **삭제**를 누르면 지워집니다.
- 인증은 Identity Toolkit REST(`accounts:signInWithPassword`, `securetoken`의 `refresh_token`)만 사용합니다. 외부 SDK·CDN을 불러오지 않습니다.
- DB 요청은 모두 `?auth=<idToken>`을 붙인 REST/SSE 요청입니다. 로그인 전에는 DB로 요청을 보내지 않습니다.
- 토큰 값은 화면·콘솔·로그에 출력하지 않습니다(오류 안내 문구에는 상태만 표시).
- 사용자 입력은 모두 `textContent`로만 그려 외부에서 들어온 HTML이 실행되지 않습니다.

## 파일 구성

```
index.html                 화면 구조 · 탭 · 잠금 화면 · 템플릿
styles.css                 라벤더·화이트 테마, 반응형, PWA 스타일
app.js                     UI 렌더링 · localStorage · 인증 · REST/SSE 동기화
manifest.json              PWA 매니페스트 (홈 화면 추가)
sw.js                      서비스 워커 (오프라인 앱 셸)
icons/                     앱 아이콘 (SVG · PNG 192/512 · maskable · apple-touch)
.nojekyll                  GitHub Pages Jekyll 처리 생략
```

## 로컬에서 미리 보기

ES 모듈과 서비스 워커는 `file://`에서 동작하지 않으므로 간단한 정적 서버로 확인하세요.

```bash
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000
```

## 기술 스택

- 순수 HTML / CSS / JavaScript (프레임워크·빌드 도구·외부 SDK 없음)
- Firebase Authentication — Identity Toolkit REST (`fetch`)
- Firebase Realtime Database — REST(`GET`/`POST`/`PATCH`/`DELETE`) + SSE(`EventSource`) 스트림, 모든 요청에 `auth` 토큰
- Pretendard 웹폰트 (jsDelivr CDN) — 실패 시 시스템 한글 폰트로 대체
