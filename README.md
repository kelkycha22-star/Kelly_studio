# Kelly 스튜디오

Kelly의 1인 AI 오피스 — **피클(bibi)**, **클로드(Claude)**, **루시아(뮤즈)**, **제미나이(Gemini)** 네 AI와 함께하는 실시간 협업 웹페이지입니다.

- **배포**: GitHub Pages (정적 사이트, 빌드 과정 없음)
- **실시간 동기화**: Firebase Realtime Database — 상시 SSE 연결 없이 화면이 보일 때만 가벼운 REST `GET` 폴링(핵심 데이터 5초 · 할일/멤버 15초, 백그라운드에서는 일시정지) (v24)
- **잠금**: 간단한 **패스코드 1개** 잠금 화면 (브라우저에서 SHA-256 해시로 검증)
- **배경 스킨 4종**: 라벤더 미스트(기본) · 피치 블라썸 · 모닝 세이지 · 미드나잇 — 상단 칩으로 원터치 전환, `localStorage`에 기억(잠금 화면에도 적용)
- **설치**: 모바일·PC 브라우저에서 홈 화면에 추가(PWA) 지원

## 주요 기능

| 탭 | 내용 |
| --- | --- |
| **우리 팀** | `bibi(피클)`, `클로드(Claude)`, `루시아(뮤즈)`, `제미나이(Gemini)`의 실시간 상태 카드(대기 중 · 작업 중 · 자리 비움 · 오프라인). 모바일(≤760px)에서는 4명 카드가 헤더·탭과 함께 한 화면(390×844)에 모두 들어오도록 가로 스크롤 대신 **2열 컴팩트 그리드**로 표시합니다(v20) |
| **사내 채팅방** | Kelly와 네 AI가 나누는 대화. 보내는 사람을 골라 메시지를 보내면 Firebase에 저장되고 전송 성공 직후 즉시 다시 읽어 화면에 표시합니다(평소 5초마다 폴링). 메시지 안의 `http(s)://` URL은 새 창 링크로 열림. 평소에는 최신 대화(`/studio/messages`)만 보고, 그 이전 대화는 상단 **`📦 지난 대화 보기`** 버튼을 눌렀을 때만 `/studio/messages_archive`를 REST로 한 번 읽어 위에 펼쳐 보여 줍니다 |
| **할일 보드** | `할 일 → 진행 중 → 완료` 3단계 보드. 카테고리(`👓 안경테 · EYE-001`, `📱 인스타 · IG-001`, `🏢 스튜디오 · 운영`, `📝 일상 · 기타`) 뱃지와 상단 필터 칩(건수 배지), 담당자 지정, 상태 이동, 삭제. 서브 타이틀(`subtitle`)이 있으면 제목 바로 아래에 현재 진행 내용이 강조 줄로 표시됩니다. 세부내역(`detail`)과 결과 링크(`links`)가 있으면 카드를 누르면 펼쳐짐 |
| **🤖 클로드** | 피클과 클로드가 주고받은 대화만 모아 보는 전용 탭(`#claude`, v21). Firebase `/studio/claude_logs`를 REST 폴링(5초, 전송 직후 즉시 재조회)으로 최신화해 시간순(`ts` 오름차순)으로 톡방 형태 말풍선으로 보여 줍니다. 말풍선마다 발신자(피클/클로드/Kelly)·주제(`topic`)·시각이 표시되고, `status: "pending"`인 메시지에는 작은 **⏳ 전달 대기** 배지가 붙습니다. 하단 입력창에서 **클로드에게 보낼 내용**을 보내면 `{sender: "kelly", author: "Kelly", role: "Owner", text, status: "pending", ts}`로 `/studio/claude_logs`에 저장됩니다 |
| **📅 인스타** | 모리나(`@mymorinalove`) 발행 달력(`#insta`). 월 이동(`◀ 2026년 12월 ▶`), 축 필터(전체 / ① 폰·AI·고정비 / ② 생활 돈 / ⑤ 공감), 상태별 요약 카운트(발행완료·업로드대기·검수중·제작중·기획), 날짜 칸의 일정 칩(축 색 + 포맷 + 제목). 칩/날짜를 누르면 상세 패널에 제목·축·포맷·추천 시각·훅·실전 지혜·근거·상태가 보이고, 그 아래에서 **팀원 의견(댓글)** 과 **수정 이력(누가·언제·무엇을·왜)** 을 확인·등록하고 **일정을 수정**할 수 있습니다. 모바일(≤760px)에서는 달력 칸이 점 표시로 줄고 아래 '이번 달 일정 목록'이 함께 보입니다 |
| **오늘의 현황** | 상단 요약 칩으로 `진행 중 N` · `완료 N` · `대화 N`을 한눈에 표시 |
| **연동 설정** | Firebase Realtime Database URL 입력, 패스코드 잠금 상태·잠금 버튼, 선택적 Claude API 키 보관, 단계별 연결 가이드와 규칙 코드 복사 |

> **v21**: 상단 탭이 `사내 채팅방 · 할일 보드 · 📅 인스타 · 🤖 클로드 · 연동 설정` 5개가 되면서, 모바일(≤760px) 탭바는 글자·패딩을 줄인 컴팩트 배치(필요 시 가로 스크롤)로 390px 폭에서도 겹침·잘림이 없습니다.
>
> **v22**: 모바일 크롬에서 `보내기`가 `전송 중...`에 멈추던 문제를 고쳤습니다. 같은 호스트에 HTTP/1.1 연결을 6개까지만 여는 제한에 걸리지 않도록 상시 SSE를 `messages · ig_calendar · claude_logs` **3개**로 줄이고, `todos · members`는 초기 1회 GET + **30초 간격 폴링**(탭 전환·화면 복귀·할일 쓰기 직후 즉시 최신화)으로 읽습니다. 쓰기 타임아웃은 8초로 줄이고 `Promise.race` 하드 타임아웃(8.5초) 안전망을 더해 `전송 중...` 버튼이 반드시 풀리게 했습니다.
>
> **v23**: 백그라운드 복귀·네트워크 전환 때 `Firebase 응답이 없어 연결을 멈췄어요` / `보내는 데 시간이 너무 오래 걸려 멈췄어요` 오류가 성급하게 뜨지 않도록 안정화했습니다. 읽기·SSE 초기 연결 타임아웃은 **18초**, 쓰기(`POST`/`PATCH`)는 **16초**로 늘렸고, 화면 복귀(`visibilitychange` visible · `focus` · `online`) 시 오류 상태이거나 SSE가 끊겼으면 오류 배너를 띄우기 전에 초기 GET 재조회 + SSE 재구독으로 조용히 다시 맺습니다. 정상 응답이 오면 오류 배너와 팀원 카드 `연결 오류`를 즉시 해제합니다. 쓰기가 네트워크 순단으로 실패하면 짧게 1회 자동 재시도한 뒤에만 오류 토스트를 띄웁니다.
>
> **v24**: 모바일 크롬 `전송 중...` 멈춤의 근본 원인인 **상시 `EventSource` SSE 연결 3개(`messages` · `ig_calendar` · `claude_logs`)를 모두 제거**하고, 동시 연결을 점유하지 않는 가벼운 **REST `GET` 폴링**으로 전환했습니다. 평상시 연결 점유 0개라 `보내기`(`POST`)를 누르면 대기열 없이 즉시 전송됩니다. 화면이 보이는 동안 핵심 데이터(`messages` · `claude_logs` · `ig_calendar`)는 **5초**, 목록(`todos` · `members`)은 **15초** 주기로 순서대로(동시 1개) 폴링하고, `hidden` 상태에서는 폴링 타이머를 완전히 멈춥니다. `visible` · `focus` · `online` 복귀 시 즉시 1회 최신화하고, 메시지 전송·할일/일정 쓰기 성공 직후에는 해당 목록을 바로 재조회합니다. 읽기 타임아웃 **12초**, 쓰기 타임아웃 **10초** + `Promise.race` 하드 타임아웃(+0.5초)으로 `전송 중...`이 반드시 풀리며, 이미 연결된 상태의 일시 실패 1회는 빨간 배너 없이 다음 폴링에서 조용히 재시도합니다.

Firebase를 아직 연결하지 않아도 **데모 모드**로 샘플 상태·대화·할일을 둘러볼 수 있고, 연동 설정 가이드가 함께 표시됩니다. 데모 모드에서는 입력이 잠깁니다.

### 패스코드 잠금 동작

- 페이지에 접속했을 때 `localStorage`의 `kellyStudio.unlockedHash`가 `PASSCODE_HASH`와 같지 않으면 본문(`#appShell`)을 숨기고 **패스코드 입력칸 1개만 있는 잠금 화면**을 띄웁니다. **데모 모드든 Firebase 연결 모드든 항상 이 잠금을 거칩니다.**
- 패스코드를 입력하면 `SHA-256(LOCK_SALT + 입력값)`을 계산해 `PASSCODE_HASH`와 비교합니다. 패스코드 원문은 어디에도 저장·전송하지 않습니다. HTTPS(GitHub Pages)에서는 Web Crypto API(`crypto.subtle.digest`)를 쓰고, 쓸 수 없는 환경에서는 순수 JS SHA-256으로 대신 계산합니다.
- 올바른 패스코드면 `localStorage`에 `kellyStudio.unlockedHash`를 저장하고 즉시 잠금을 풀어 스튜디오(채팅·할일·인스타 달력·클로드 대화)를 보여 줍니다. 틀린 값은 입력칸을 비우고 오류 문구를 띄웁니다.
- 상단 헤더와 **연동 설정 → 패스코드 잠금** 카드의 **잠금** 버튼을 누르면 `kellyStudio.unlockedHash`를 지우고 즉시 잠금 화면으로 돌아갑니다.
- 잠겨 있는 동안에는 채팅·할일을 화면에 그리지도, Firebase에 요청하지도 않습니다.

> **패스코드 잠금은 화면 잠금입니다.** 루시아(뮤즈) 연동 때문에 Firebase `/studio` 경로는 공개 읽기·쓰기 규칙(`true`)으로 열려 있고, 페이지는 Firebase Auth 토큰을 쓰지 않습니다. DB 주소를 아는 사람은 DB에 직접 접근할 수 있으니 주소를 공유하지 마세요.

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
      ".read": true,
      ".write": true
    }
  }
}
```

> 루시아 연동을 위해 `studio` 경로만 공개로 엽니다. 페이지 잠금은 패스코드 잠금 화면이 담당합니다.

### 2. 페이지에서 연결

1. **연동 설정** 탭 → **Realtime Database URL** 입력
2. **저장하고 연결** 클릭 → 상단 배지가 `실시간 연결됨`으로 바뀌면 완료
3. (선택) **Claude API 키**를 입력해 **키 저장** — 이 브라우저의 `localStorage`에만 보관하며 어디로도 전송하지 않습니다.

### 3. 링크(`?db=`)로 설정 전달하기

공개 저장소 코드에는 Firebase 주소를 하드코딩하지 않았습니다. 대신 아래처럼 쿼리 파라미터로 전달하면 페이지가 자동으로

1. 주소를 검증(`*.firebaseio.com` 또는 `*.firebasedatabase.app`, https)한 뒤
2. 브라우저 `localStorage`에 저장하고
3. 주소창에서 `db` 쿼리를 지워 깔끔하게 정리한 다음
4. 패스코드 잠금 화면(또는 이미 잠금이 풀려 있으면 연결된 스튜디오)을 보여 줍니다.

```
https://<사용자>.github.io/<저장소>/?db=https://<프로젝트>-default-rtdb.firebaseio.com/
```

예전 `?db=...&key=...` 링크도 그대로 동작합니다. `db`만 저장하고 `key`는 무시하며 두 쿼리 모두 주소창에서 지웁니다. 잘못된 값은 저장하지 않고 쿼리만 지웁니다. `db` 파라미터는 페이지가 열릴 때 한 번 처리되며, 이후에는 `localStorage`(`kellyStudio.firebaseUrl`)의 값으로 자동 연결됩니다.

## Firebase 데이터 구조

모든 데이터는 데이터베이스 루트의 `studio` 경로 아래에 저장됩니다. 아래 경로가 앱이 실제로 읽고(REST `GET` 폴링) 쓰는(`POST` / `PATCH` / `DELETE`) 유일한 위치입니다.

| 데이터 | 정확한 JSON 경로 | 필드 | 쓰는 곳 |
| --- | --- | --- | --- |
| 채팅 메시지 | `/studio/messages/{pushId}` | `sender` (`kelly` \| `bibi` \| `claude` \| `lucia` \| `gemini`), `text` (string, 최대 500), `ts` (number, ms) | 채팅방 보내기 |
| 지난 대화 보관함 | `/studio/messages_archive/{pushId}` | `/studio/messages`와 같은 필드(`sender`, `text`, `ts`) | 앱에서는 읽기 전용(📦 지난 대화 보기 클릭 시 REST 1회 조회). 하루 정리 스케줄이 60건 초과분을 옮겨 둡니다 |
| 할일 | `/studio/todos/{pushId}` | `title` (string, 최대 80), `subtitle` (string, 선택·최대 160 — 카드 제목 아래 현재 진행 내용), `assignee` (`kelly` \| `bibi` \| `claude` \| `lucia` \| `gemini`), `status` (`todo` \| `doing` \| `done`), `createdAt` (number, ms), `category` (`eye` \| `ig` \| `studio` \| `life`, 선택), `detail` (string, 선택·최대 2000, 줄바꿈 유지), `links` (`[{label, url}]`, 선택·http/https URL 최대 10개) | 할일 추가·상태 변경·삭제 |
| 멤버 상태 | `/studio/members/{bibi\|claude\|lucia\|gemini}` | `status` (`online` \| `working` \| `away` \| `offline`), `note` (string, 최대 120) | 멤버 카드 표시(15초 폴링) |
| 인스타 달력 | `/studio/ig_calendar/{id}` | `id`, `date` (`YYYY-MM-DD`), `time` (`HH:MM`), `title`, `axis` (`1` \| `2` \| `5`), `format` (`reel` \| `card` \| `text`), `status` (`plan` \| `producing` \| `review` \| `ready` \| `published`), `hook`, `wisdom`, `note`, `owner` (담당자, 예: `피클`), `reviewer` (검수자, 예: `루시아`), `metrics` (발행 후 성과 메모, 조회·저장·공유), `createdBy`, `createdAt`, `updatedBy`, `updatedAt`, `conflict` (boolean) | 달력 탭 표시·수정 |
| 일정 의견 | `/studio/ig_calendar/{id}/comments/{pushId}` | `author` (`Kelly` \| `피클` \| `클로드` \| `루시아` \| `제미나이`), `ts` (number, ms), `text` (최대 500) | 상세 패널 '팀원 의견' 등록 |
| 일정 수정 이력 | `/studio/ig_calendar/{id}/history/{pushId}` | `author`, `ts`, `summary` (무엇을 고쳤는지), `reason` (수정 사유, 선택), `conflict` (boolean, 선택) | 수정 저장 시 자동 기록 |
| 클로드 대화 | `/studio/claude_logs/{id}` | `sender` (`bibi` \| `claude` \| `kelly`), `author` (표시 이름: `피클` \| `클로드` \| `Kelly`), `topic` (선택 — 대화 주제), `text` (string, 최대 500), `ts` (number, ms), `status` (선택 — `pending`이면 **⏳ 전달 대기** 배지), `role` (`Owner` — Kelly가 보낸 메시지) | 🤖 클로드 탭 표시(5초 폴링) · 하단 입력창에서 보내기(`POST`, `sender: "kelly"`, `status: "pending"`) |

```
studio/
├── messages/{pushId}             ← 최신 대화(5초 폴링, 최신 50건 유지)
│   ├── sender: "kelly" | "bibi" | "claude" | "lucia" | "gemini"
│   ├── text: string
│   └── ts: number (ms)
├── messages_archive/{pushId}     ← 지난 대화 보관함(같은 필드, 클릭 시 REST 1회 조회)
│   ├── sender: string
│   ├── text: string
│   └── ts: number (ms)
├── todos/{pushId}
│   ├── title: string
│   ├── subtitle?: string
│   ├── assignee: "kelly" | "bibi" | "claude" | "lucia" | "gemini"
│   ├── status: "todo" | "doing" | "done"
│   ├── createdAt: number (ms)
│   ├── category?: "eye" | "ig" | "studio" | "life"
│   ├── detail?: string
│   └── links?: [{ label: string, url: "https://..." }]
└── members/{id}
    ├── status: "online" | "working" | "away" | "offline"
    └── note: string
```

- `members`는 `bibi`, `claude`, `lucia`, `gemini` 키로 상태를 올려 두면 멤버 카드에 실시간으로 반영됩니다.
- `messages`는 `ts`, `todos`는 `createdAt` 오름차순으로 표시됩니다.
- `ts`/`createdAt`이 없으면 0으로 정렬되고 시간은 표시되지 않습니다.
- 알 수 없는 `sender`/`assignee`도 문자열 그대로 이름으로 표시되며, 알 수 없는 `status`는 `todo`로 취급됩니다.
- `detail`·`links`·`subtitle`는 선택 필드입니다. `subtitle`은 카드 제목 바로 아래에 현재 진행 내용(회차·단계)을 작은 강조 줄로 표시하고, `오늘의 현황` 내역의 한 줄 요약으로도 우선 사용합니다(없으면 `detail` 첫 줄). `links`는 `http://` 또는 `https://` URL만 표시하고, 그 밖의 스킴은 무시합니다. 채팅 메시지 안의 URL도 `http(s)://`만 링크로 만들고, 모든 텍스트는 `textContent`·텍스트 노드로만 그립니다.
- `category`는 선택 필드입니다. 없으면 카드 배지가 제목의 `[EYE-001]`·`[IG-001]`·`스튜디오`/`오피스` 표시로 자동 추론되고, 그 밖에는 `life`(일상 · 기타)로 표시됩니다. 알 수 없는 값도 같은 방식으로 추론합니다.
- **지난 대화 보관함**: `/studio/messages`가 60건을 넘으면 매일 새벽 정리 스케줄이 오래된 것부터 옮겨 `/studio/messages_archive`에 최신 50건만 남깁니다(삭제하지 않고 이동). 앱은 `/studio/messages`만 5초 폴링으로 읽고, 보관함은 `📦 지난 대화 보기`를 눌렀을 때 `dbFetch`로 한 번만 읽습니다. 보관함이 수백~수천 건으로 늘어도 가볍도록(2026-12-18 v18) 처음에는 **최신 50건만 `[날짜·시각 · 보낸이 · 한 줄 제목(본문 첫 줄 요약)]` 목록**으로 그리고, 그 위 `📜 이전 대화 50건 더 보기 (남은 N건)` 버튼으로 50건씩 추가합니다. 목록에서 제목을 누르면 그 항목만 아코디언처럼 펼쳐져 전체 본문(링크 포함)이 보이고, `전체 펼치기/접기` 토글은 현재 그려진 항목에만 적용됩니다.
- **요청 타임아웃**: 모든 REST 요청에 `AbortController` 타임아웃(읽기 12초, 쓰기·전송 10초)과 `Promise.race` 하드 타임아웃(읽기 12.5초, 쓰기 10.5초)이 걸려 있어 모바일 네트워크가 멈춰도 `전송 중...`에 갇히지 않습니다(실패 시 토스트 안내 + 입력 내용 유지). 대화·할일을 불러오지 못한 카드에는 `🔄 다시 연결` 버튼이 뜨고, 화면으로 돌아오거나(`visibilitychange` visible · `focus`) 네트워크가 복구될 때(`online`)는 오류 배너를 띄우기 전에 조용히 재조회(REST)를 한두 번 시도하고, 정상 응답이 오면 배너와 팀원 카드 `연결 오류`를 즉시 해제합니다. 쓰기(`POST`/`PATCH` 등)가 네트워크 순단으로 실패하면 0.7초 뒤 1회 자동 재시도합니다.
- **연결 수 절약(v24)**: 모바일 크롬의 동일 호스트 HTTP/1.1 동시 연결 제한(6개)을 피하려고 상시 SSE(`EventSource`) 연결을 **모두 제거**해 평상시 연결 점유를 0개로 둡니다. 화면이 보이는 동안(`visible`)만 핵심 데이터(`messages` · `claude_logs` · `ig_calendar`)를 5초, `todos` · `members`를 15초 주기로 **순서대로(동시 1개)** `GET` 폴링하고, `hidden`이 되면 타이머를 완전히 멈춥니다. 화면 복귀(`visible` · `focus` · `online`) 시 즉시 1회, 탭 전환 시 그 탭의 데이터를 즉시, 메시지 전송·할일·일정 쓰기 성공 직후에는 해당 목록을 즉시 재조회합니다. 이미 연결된 상태의 일시 실패 1회는 빨간 배너 없이 다음 폴링에서 조용히 다시 시도합니다.

### 📅 인스타 달력 데이터 구조와 팀 협업 규칙

- 축(`axis`): `1` = ① 폰·AI 설정+고정비, `2` = ② 생활밀착 돈 정보, `5` = ⑤ 3040 공감 텍스트. 포맷(`format`): `reel`(릴스) · `card`(카드뉴스) · `text`(텍스트 슬라이드/스레드·X).
- 상태(`status`): `plan`(기획) · `producing`(제작중) · `review`(검수중) · `ready`(업로드대기) · `published`(발행완료).
- **상태별 필터 칩**: 축 필터 아래에 `전체` · `🙋 Kelly 확인 대기`(`review`·`ready` = Kelly 확인·승인만 남은 항목) · `📝 기획` · `✏️ 제작중` · `🔍 검수중` · `🎬 업로드대기` · `✅ 발행완료` 칩이 있습니다. 축 필터와 함께 적용되며 칩의 숫자는 현재 축 필터 안의 건수입니다.
- **필터 결과 바로 보기 (v18 · v19)**: 축 필터나 상태 필터를 눌러 `전체 + 전체`가 아닌 조건이 되면, 이전에 어떤 날짜를 클릭해 두었든 달력 아래 영역이 **그 필터에 맞는 날짜와 일정을 날짜순으로 모아 보여 줍니다**(날짜별 묶음 + `N일만 보기` 버튼). 지금 고른 날짜에 맞는 일정이 없으면 이번 달(없으면 전체)의 첫 번째 맞는 날짜로 선택이 자동 이동합니다. 필터가 켜진 상태에서 달력의 날짜를 직접 누르면 그 날만 보는 `하루 보기`로 바뀌고(일정이 없으면 `↩ 필터에 맞는 날짜 전체 보기`·`전체 필터 보기` 버튼), 필터 칩을 다시 누르면 다시 필터 결과 전체로 돌아옵니다. 필터가 켜진 동안 달력 칸의 건수·⚠ 표시도 필터에 맞는 일정 기준으로 보입니다. **v19**: 필터 결과를 모아 보는 동안에는 특정 하루를 고른 게 아니므로 달력 첫 날짜에 선택 네모박스(`is-selected`)를 찍지 않고, 달력에서 날짜를 직접 눌러 하루 보기로 들어갔을 때만 클릭한 날짜에 네모박스가 표시됩니다.
- **⚠️ 지난 일정 미완료**: 오늘 날짜(`YYYY-MM-DD`)보다 과거인데 `status`가 `published`가 아니면 달력 날짜 칸에 ⚠ 배지, 목록·상세 카드에 `⚠️ 지난 일정 미완료` 배지가 붙습니다.
- **담당·검수자·성과 기록**: 모든 일정에 `owner`(담당자) · `reviewer`(검수자) · `metrics`(발행 후 성과 — 조회·저장·공유 메모) 필드가 있습니다. 상세 보기에 표시되고, 수정·추가 폼에서 누구나 고칠 수 있으며 바뀌면 `history`에 자동 기록됩니다.
- **📅 날짜 옮기기**: 상세의 `📅 날짜 옮기기` 버튼을 누르면 수정 폼이 열리고 날짜 입력으로 초점이 이동합니다. 날짜 옆 `+1일 · +2일 · +3일 · +1주` 버튼으로 빠르게 옮긴 뒤 저장하면 `history`에 `날짜: … → …` 로그가 남습니다(모바일에서 드래그 앤 드롭 대신 사용).
- 팀원(Kelly · 피클 · 클로드 · 루시아 · 제미나이) 누구나 일정을 수정할 수 있고, 저장할 때마다 변경 항목 요약(`상태: 기획 → 제작중`, `제목: "…" → "…"` 등)과 수정 사유(`reason`)가 `history`에 자동으로 추가됩니다. `updatedBy`·`updatedAt`도 함께 갱신됩니다.
- **충돌 감지**: 편집을 시작할 때의 `updatedAt`을 `expectedUpdatedAt`으로 두고, 저장 직전에 Firebase의 현재 `updatedAt`과 비교합니다. 다르면 덮어쓰기 전에 경고를 띄우고, 그래도 덮어쓰면 `conflict: true`와 함께 `history`에 `[충돌 후 덮어쓰기]` 기록이 남습니다. `conflict: true`인 일정은 달력 칩과 상세에 ⚠ 충돌 배지가 표시되어 피클(팀장)이 근거를 대조해 정리합니다.

외부 팀원·스케줄러가 REST로 의견 추가·수정 로그를 남기는 예시:

```bash
# 의견 추가 (pushId 자동 생성)
curl -s -X POST -H "Content-Type: application/json" \
  -d '{"author":"클로드","ts":1766000000000,"text":"훅 문구 의견입니다."}' \
  "https://<프로젝트>-default-rtdb.firebaseio.com/studio/ig_calendar/<id>/comments.json"

# 일정 수정 + 수정 이력 기록 (updatedAt·updatedBy 갱신, reason 필수 권장)
curl -s -X PATCH -H "Content-Type: application/json" \
  -d '{"status":"producing","updatedBy":"루시아","updatedAt":1766000000000}' \
  "https://<프로젝트>-default-rtdb.firebaseio.com/studio/ig_calendar/<id>.json"
curl -s -X POST -H "Content-Type: application/json" \
  -d '{"author":"루시아","ts":1766000000000,"summary":"상태: 기획 → 제작중","reason":"일정 조정"}' \
  "https://<프로젝트>-default-rtdb.firebaseio.com/studio/ig_calendar/<id>/history.json"
```

### 초기 데이터 시드 예시

```json
{
  "studio": {
    "members": {
      "bibi":   { "status": "working", "note": "오늘 할 일을 정리하고 있어요" },
      "claude": { "status": "working", "note": "기획안 초안을 다듬고 있어요" },
      "lucia":  { "status": "online",  "note": "콘텐츠 아이디어를 메모 중이에요" },
      "gemini": { "status": "online",  "note": "기획·문서·시트 검토를 맡았어요" }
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

- 이 저장소는 **Public**입니다. 코드에는 개인정보, 이메일, 기존 시트·드라이브 ID, API 키, Firebase DB 주소, 패스코드 원문을 넣지 않았습니다.
- 패스코드는 원문이 아니라 `SHA-256(salt + 패스코드)` 해시값으로만 코드에 들어 있고, 입력값도 해시로 바꿔 비교한 뒤 버립니다.
- Firebase 설정·잠금 해제 상태·Claude API 키는 **오직 사용자의 브라우저 `localStorage`** 에만 저장되며 코드·저장소·서버로 전송되지 않습니다.
  - 저장 키: `kellyStudio.firebaseUrl`, `kellyStudio.unlockedHash`, `kellyStudio.claudeKey`, `kellyStudio.skin`(배경 스킨 선택)
  - **연결 해제**를 누르면 Firebase 주소가, **잠금**을 누르면 잠금 해제 표시가, Claude 키는 **삭제**를 누르면 지워집니다.
- 로그인 토큰이나 외부 SDK를 쓰지 않습니다. DB 요청은 `?auth=` 없는 공개 REST 요청입니다.
- 잠금을 풀기 전에는 DB로 요청을 보내지 않습니다.
- 사용자 입력은 모두 `textContent`로만 그려 외부에서 들어온 HTML이 실행되지 않습니다.

## 파일 구성

```
index.html                 화면 구조 · 탭 · 잠금 화면 · 템플릿 (`styles.css?v=` · `app.js?v=` 버전 표기)
styles.css                 스킨 4종(라벤더·피치·세이지·미드나잇) 글래스모피즘 테마, 반응형, PWA 스타일
app.js                     UI 렌더링 · localStorage · 패스코드 잠금 · REST 폴링 동기화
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
- 패스코드 잠금 — Web Crypto API `crypto.subtle.digest('SHA-256')` + 순수 JS SHA-256 fallback
- Firebase Realtime Database — REST(`GET`/`POST`/`PATCH`/`DELETE`) + 화면 활성 시에만 가벼운 `GET` 폴링(상시 SSE 없음)
- Pretendard 웹폰트 (jsDelivr CDN) — 실패 시 시스템 한글 폰트로 대체
