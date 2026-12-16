# Kelly 스튜디오

Kelly의 1인 AI 오피스 — **피클(bibi)**, **클로드(Claude)**, **루시아(뮤즈)** 세 AI와 함께하는 실시간 협업 웹페이지입니다.

- **배포**: GitHub Pages (정적 사이트, 빌드 과정 없음)
- **실시간 동기화**: Firebase Realtime Database (`onValue` 리스너)
- **설치**: 모바일·PC 브라우저에서 홈 화면에 추가(PWA) 지원

## 주요 기능

| 탭 | 내용 |
| --- | --- |
| **우리 팀** | `bibi(피클)`, `클로드(Claude)`, `루시아(뮤즈)`의 실시간 상태 카드(대기 중 · 작업 중 · 자리 비움 · 오프라인) |
| **사내 채팅방** | Kelly와 세 AI가 나누는 대화. 보내는 사람을 골라 메시지를 보내면 Firebase에 저장되고 1초 안에 동기화 |
| **할일 보드** | `할 일 → 진행 중 → 완료` 3단계 보드. 담당자 지정, 상태 이동, 삭제 |
| **연동 설정** | Firebase Realtime Database URL 입력·연결, 선택적 Claude API 키 보관, 단계별 연결 가이드와 규칙 코드 복사 |

Firebase를 아직 연결하지 않아도 **데모 모드**로 샘플 상태·대화·할일을 둘러볼 수 있고, 연동 설정 가이드가 함께 표시됩니다. 데모 모드에서는 입력이 잠깁니다.

## 사용 방법

### 1. Firebase Realtime Database 만들기

1. [Firebase 콘솔](https://console.firebase.google.com/)에서 **프로젝트 만들기**
2. **빌드 → Realtime Database → 데이터베이스 만들기** (위치 예: `asia-southeast1`, 테스트 모드로 시작)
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

> 이 규칙은 `studio` 경로만 엽니다. 주소를 아는 사람이면 누구나 읽고 쓸 수 있으니 **민감한 내용은 올리지 말고 개인용으로만** 사용하세요. 더 안전하게 쓰려면 Firebase Authentication을 붙여 규칙을 좁히세요.

### 2. 페이지에서 연결

1. **연동 설정** 탭 → **Realtime Database URL** 칸에 복사한 주소를 붙여넣기
2. **저장하고 연결** 클릭 → 상단 배지가 `실시간 연결됨`으로 바뀌면 완료
3. (선택) **Claude API 키**를 입력해 **키 저장** — 이 브라우저의 `localStorage`에만 보관하며 어디로도 전송하지 않습니다.

## Firebase 데이터 구조

모든 데이터는 데이터베이스 루트의 `studio` 경로 아래에 저장됩니다.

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

`members`는 `bibi`, `claude`, `lucia` 키로 상태를 올려 두면 멤버 카드에 실시간으로 반영됩니다. 예:

```json
{
  "studio": {
    "members": {
      "bibi": { "status": "working", "note": "오늘 할 일을 정리하고 있어요" }
    }
  }
}
```

## 보안 · 개인정보

- 이 저장소는 **Public**입니다. 코드에는 개인정보, 이메일, 기존 시트·드라이브 ID, API 키를 넣지 않았습니다.
- Firebase DB 주소와 Claude API 키는 **오직 사용자의 브라우저 `localStorage`** 에만 저장되며 코드·저장소·서버로 전송되지 않습니다.
  - 저장 키: `kellyStudio.firebaseUrl`, `kellyStudio.claudeKey`
  - 사이트 데이터를 지우거나 **연결 해제**(Firebase) / **삭제**(Claude 키)를 누르면 함께 지워집니다.
- 채팅과 할일에 적은 내용은 Firebase에 저장되며, 위 규칙에서는 주소를 아는 사람이 누구나 볼 수 있습니다.
- 사용자 입력은 모두 `textContent`로만 그려 외부에서 들어온 HTML이 실행되지 않습니다.

## 파일 구성

```
index.html                 화면 구조 · 탭 · 템플릿
styles.css                 라벤더·화이트 테마, 반응형, PWA 스타일
app.js                     UI 렌더링 · localStorage · Firebase onValue 동기화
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

- 순수 HTML / CSS / JavaScript (프레임워크·빌드 도구 없음)
- Firebase JS SDK `10.12.2` (modular, ESM) — `gstatic.com` CDN에서 동적 import
- Pretendard 웹폰트 (jsDelivr CDN) — 실패 시 시스템 한글 폰트로 대체
