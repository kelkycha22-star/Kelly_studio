/* Kelly 스튜디오 — app.js (v28)
 *
 * - 정적 페이지(GitHub Pages) 하나로 동작한다. 빌드·외부 SDK 없음.
 * - Firebase Realtime Database 주소·Web API Key·Claude API 키는
 *   이 브라우저의 localStorage에만 저장된다. 저장소 코드나 서버로 보내지 않는다.
 * - 페이지는 **Firebase 이메일/비밀번호 로그인**을 거쳐야 열린다(auth.js).
 *   로그인 토큰(idToken·refreshToken)은 localStorage에만 저장하고 만료 전에 자동 갱신하며,
 *   모든 Realtime Database REST 요청에 `?auth=<idToken>`을 붙인다.
 * - 데이터: Realtime Database REST + 가벼운 GET 폴링
 *   (v24: 상시 SSE 제거, v25: auth 연동, v26: ETag 조건부 GET 304 스킵 + shallow 폴백 + 활성 탭 우선 5초/30초 폴링,
 *    v27: 팀원 표시 이름 '루시아' → '루나레나' — 내부 ID `lucia`와 저장 데이터는 그대로,
 *    v28: 피클 표시 이름 'bibi' → 'vivivi' — 내부 ID `bibi`와 저장 데이터는 그대로).
 */

import { createAuthClient } from './auth.js?v=28';

// 화면의 버전 배지(#appVersionBadge)와 맞히는 현재 앱 버전 — 자산 쿼리·SW 버전과 함께 올린다
const APP_VERSION = 'v28';

const STORAGE_KEY_DB = 'kellyStudio.firebaseUrl';
const STORAGE_KEY_API = 'kellyStudio.firebaseApiKey';
const STORAGE_KEY_LOGIN_EMAIL = 'kellyStudio.loginEmail';
const STORAGE_KEY_CLAUDE = 'kellyStudio.claudeKey';
const STORAGE_KEY_SKIN = 'kellyStudio.skin';

const DB_ROOT = 'studio';
const ARCHIVE_PATH = `${DB_ROOT}/messages_archive`;
const CONNECT_TIMEOUT_MS = 13000; // 초기 연결 안전망 — 읽기 타임아웃(12초)+하드 여유(0.5초)보다 살짝 길게
const READ_TIMEOUT_MS = 12000;   // 읽기(REST GET 폴링) 응답 상한 — 모바일 네트워크 전환에도 12초 안에 풀린다
const WRITE_TIMEOUT_MS = 10000;  // 쓰기(POST·PATCH·PUT·DELETE) 상한 — '전송 중...'에 오래 갇히지 않게 10초
const HARD_TIMEOUT_GRACE_MS = 500; // AbortController가 지연돼도 finally가 반드시 실행되게 하는 하드 타임아웃 여유
const WRITE_RETRY_DELAY_MS = 700;  // 쓰기 네트워크 순단 시 1회 자동 재시도 전 대기
const RESUME_RETRY_DELAY_MS = 1500; // 화면 복귀·네트워크 복구 뒤 조용한 재시도 간격
const RECONNECT_DELAY_MS = 8000;   // 계속 실패할 때 다음 자동 재연결 간격
const CORE_POLL_INTERVAL_MS = 5000;  // 활성 탭 핵심 데이터 확인 주기(v26: ETag 조건부 GET)
const IDLE_POLL_INTERVAL_MS = 30000; // 그 밖의 데이터(다른 탭·목록) 확인 주기 — 30초마다 1회
const SHALLOW_FULL_REFRESH_MS = 30000; // ETag를 못 쓸 때(shallow 폴백): 기존 항목 내용 수정을 반영하는 전체 재조회 주기


/* ---------- 사람들 ---------- */

const PEOPLE = {
  kelly: { id: 'kelly', name: 'Kelly', role: '나', short: 'K', symbol: '✨', color: '#a493e6', color2: '#7561c9', dot: '#8a78d6' },
  bibi:  { id: 'bibi',  name: 'vivivi', role: '피클',  short: 'v', symbol: '💎', color: '#a493e6', color2: '#7a66cc', dot: '#8a78d6' },
  claude:{ id: 'claude',name: '클로드', role: 'Claude', short: 'C', symbol: '🧡', color: '#e3a781', color2: '#c4784f', dot: '#cf8659' },
  lucia: { id: 'lucia', name: '루나레나', role: '뮤즈',  short: 'L', symbol: '💜', color: '#8db9ef', color2: '#4f86cf', dot: '#5c8fd6' },
  gemini:{ id: 'gemini',name: '제미나이', role: 'Gemini', short: 'G', symbol: '🔷', color: '#6cb6ea', color2: '#3b82f6', dot: '#4f9fe0' },
};

const MEMBERS = {
  bibi:   { name: 'vivivi', roleTag: '피클',   fullRole: '개인 비서 · 실행 담당', demoStatus: 'working', demoNote: '오늘 할 일을 정리하고 있어요' },
  claude: { name: '클로드', roleTag: 'Claude', fullRole: '기획 · 글 다듬기',     demoStatus: 'working', demoNote: '기획안 초안을 다듬고 있어요' },
  lucia:  { name: '루나레나', roleTag: '뮤즈',   fullRole: '콘텐츠 · 인스타 분석', demoStatus: 'online',  demoNote: '콘텐츠 아이디어를 메모 중이에요' },
  gemini: { name: '제미나이', roleTag: 'Gemini', fullRole: '기획 · 문서 · 시트 검토', demoStatus: 'online',  demoNote: 'IG-002 1차 결론안을 검토하고 있어요' },
};

const STATUS_META = {
  online:  { label: '대기 중',   tone: 'online' },
  working: { label: '작업 중',   tone: 'working' },
  away:    { label: '자리 비움', tone: 'away' },
  offline: { label: '오프라인',  tone: 'offline' },
};

const COLUMNS = [
  { id: 'todo',  title: '할 일',   color: '#8a78d6' },
  { id: 'doing', title: '진행 중', color: '#d08a2e' },
  { id: 'done',  title: '완료',    color: '#2fa37f' },
];

/* 배경 스킨: <html data-skin> + CSS 변수로 전환, 선택은 localStorage에 저장 */
const SKINS = [
  { id: 'lavender', name: '라벤더 미스트', theme: '#f5f1fc' },
  { id: 'peach',    name: '피치 블라썸',   theme: '#fdf3ec' },
  { id: 'sage',     name: '모닝 세이지',   theme: '#eff6f1' },
  { id: 'midnight', name: '미드나잇',      theme: '#0d0f22' },
];

/* 할일 카테고리: 새 항목은 드롭다운으로 고르고, 없으면 제목에서 추론한다 */
const CATEGORIES = {
  eye:    { id: 'eye',    emoji: '👓', name: '안경테',  label: '안경테 · EYE-001' },
  ig:     { id: 'ig',     emoji: '📱', name: '인스타',  label: '인스타 · IG-001' },
  studio: { id: 'studio', emoji: '🏢', name: '스튜디오', label: '스튜디오 · 운영' },
  life:   { id: 'life',   emoji: '📝', name: '일상',    label: '일상 · 기타' },
};
const CATEGORY_ORDER = ['eye', 'ig', 'studio', 'life'];
const FILTER_ALL = 'all';

/* ---------- 📅 인스타 달력 ---------- */

// 3축: ① 폰·AI 설정+고정비(릴스 주력) · ② 생활밀착 돈 정보 · ⑤ 3040 공감 텍스트
const IG_AXES = {
  '1': { id: '1', mark: '①', name: '폰·AI·고정비', short: '폰·AI', cls: 'axis1' },
  '2': { id: '2', mark: '②', name: '생활 돈',         short: '생활 돈', cls: 'axis2' },
  '5': { id: '5', mark: '⑤', name: '공감 텍스트',     short: '공감', cls: 'axis5' },
};
const IG_AXIS_ORDER = ['1', '2', '5'];

const IG_FORMATS = {
  reel: { id: 'reel', label: '릴스',      icon: '🎬' },
  card: { id: 'card', label: '카드뉴스',  icon: '🗂️' },
  text: { id: 'text', label: '텍스트',    icon: '💬' },
};
const IG_FORMAT_ORDER = ['reel', 'card', 'text'];

const IG_STATUSES = {
  plan:      { id: 'plan',      label: '기획',       icon: '📝', tone: 'plan' },
  producing: { id: 'producing', label: '제작중',     icon: '✏️', tone: 'doing' },
  review:    { id: 'review',    label: '검수중',     icon: '🔍', tone: 'review' },
  ready:     { id: 'ready',     label: '업로드대기', icon: '🎬', tone: 'ready' },
  published: { id: 'published', label: '발행완료',   icon: '✅', tone: 'done' },
};
const IG_STATUS_ORDER = ['published', 'ready', 'review', 'producing', 'plan'];

// 상태별 필터 칩 — 'Kelly 확인 대기'는 검수중(review)·업로드대기(ready) = Kelly 확인·승인만 남은 항목
const IG_STATUS_FILTERS = [
  { id: 'all',       label: '전체',                cls: 'ig-sfilter--all' },
  { id: 'kelly',     label: '🙋 Kelly 확인 대기',   cls: 'ig-sfilter--kelly' },
  { id: 'plan',      label: '📝 기획',              cls: 'ig-sfilter--plan' },
  { id: 'producing', label: '✏️ 제작중',            cls: 'ig-sfilter--producing' },
  { id: 'review',    label: '🔍 검수중',            cls: 'ig-sfilter--review' },
  { id: 'ready',     label: '🎬 업로드대기',        cls: 'ig-sfilter--ready' },
  { id: 'published', label: '✅ 발행완료',          cls: 'ig-sfilter--published' },
];

// 팀원(Kelly · 피클 · 클로드 · 루나레나 · 제미나이) 누구나 수정·의견 작성 가능. author는 표시 이름으로 저장한다.
const IG_AUTHORS = [
  { name: 'Kelly',    person: 'kelly' },
  { name: '피클',      person: 'bibi' },
  { name: '클로드',    person: 'claude' },
  { name: '루나레나',  person: 'lucia' },
  { name: '제미나이',  person: 'gemini' },
];
// v27: 팀원 표시 이름 변경 — 내부 ID(`lucia`)와 저장 데이터는 그대로, 과거 '루시아'로 저장된 라벨도 화면에서는 '루나레나'로 읽는다.
// v28: 피클 표시 이름 변경 — 내부 ID(`bibi`)와 저장 데이터는 그대로, 새 표시 이름 'vivivi' 라벨도 '피클' 작성자로 묶는다.
const IG_AUTHOR_ALIASES = {
  kelly: 'Kelly', '켈리': 'Kelly',
  bibi: '피클', '피클': '피클', '피클(bibi)': '피클', 'bibi · 피클': '피클',
  vivivi: '피클', 'vivivi · 피클': '피클', '피클(vivivi)': '피클',
  claude: '클로드', '클로드': '클로드', 'claude · 클로드': '클로드',
  lucia: '루나레나', '루나레나': '루나레나', '루시아': '루나레나', 'lucia · 뮤즈': '루나레나', '뮤즈': '루나레나',
  gemini: '제미나이', '제미나이': '제미나이', 'gemini · 제미나이': '제미나이',
};
// v27: 화면 표시용 이름 별칭 — 과거 '루시아'로 저장된 수정자·담당자·검수자·작성자 라벨도 화면에서는 '루나레나'로 보여 준다(저장 데이터는 바꾸지 않음).
// v28: 과거 'bibi' 라벨도 화면에서는 'vivivi'로 보여 준다(저장 데이터는 바꾸지 않음).
const LEGACY_TEAM_LABELS = { '루시아': '루나레나', 'lucia': '루나레나', 'lucia · 뮤즈': '루나레나', 'bibi': 'vivivi', '비비': 'vivivi', 'bibi · 피클': 'vivivi' };
function localizeTeamLabel(raw) {
  if (typeof raw !== 'string') return '';
  const text = raw.trim();
  return Object.prototype.hasOwnProperty.call(LEGACY_TEAM_LABELS, text) ? LEGACY_TEAM_LABELS[text] : text;
}

// 달력에 표시할 공휴일/명절 라벨 (2027년 월력요항 기준)
const IG_DAY_TAGS = {
  '2026-12-25': '성탄절',
  '2027-01-01': '신정',
  '2027-02-06': '설 연휴',
  '2027-02-07': '설날',
  '2027-02-08': '설 연휴',
  '2027-02-09': '대체공휴일',
};

const EMPTY_ICONS = {
  chat: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-8 8H7l-4 3V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z"/><path d="M8 11h8M8 15h5"/></svg>',
  board: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="13" rx="1.5"/></svg>',
  archive: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/></svg>',
};

/* ---------- 작은 도우미 ---------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function storageGet(key) {
  try { return localStorage.getItem(key); } catch (_err) { return null; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); return true; } catch (_err) { return false; }
}
function storageRemove(key) {
  try { localStorage.removeItem(key); } catch (_err) { /* ignore */ }
}

let toastTimer = null;
function toast(message) {
  const node = $('#toast');
  if (!node) return;
  node.textContent = message;
  node.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('is-show'), 3200);
}

/* ---------- 시간 표시 ---------- */

const timeFmt = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const dateTimeFmt = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });

function sameLocalDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  return sameLocalDay(d, now) ? timeFmt.format(d) : dateTimeFmt.format(d);
}

function dayKeyOf(ts) {
  if (!ts) return 'unknown';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabelOf(ts) {
  if (!ts) return '날짜 정보 없음';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '날짜 정보 없음';
  const now = new Date();
  if (sameLocalDay(d, now)) return '오늘';
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameLocalDay(d, yesterday)) return '어제';
  return dayFmt.format(d);
}

/* ---------- 상태 ---------- */

const state = {
  mode: 'demo', // 'demo' | 'locked' | 'connected'
  fbUrl: '',
  apiKey: '',
  activeTab: 'chat',
  conn: 'demo',
  connMessage: '',
  skin: 'lavender',
  todoFilter: FILTER_ALL,
  instaMonth: '',      // 'YYYY-MM' (비어 있으면 이번 달)
  instaAxis: FILTER_ALL,
  instaStatus: FILTER_ALL, // 상태별 필터: all | kelly | plan | producing | review | ready | published
  igDay: null,         // 달력에서 선택한 날짜(selectedDate, 'YYYY-MM-DD'). 비면 그 달의 기본 날(오늘 → 첫 일정일 → 1일)
  igSelectedId: null,  // 상세를 보고 있는 일정 id
  igFilterMode: 'day', // 'day' = 선택한 하루만 · 'filtered' = 필터에 맞는 날짜별 일정 전체 모아 보기
  igEditing: false,    // 수정 폼 열림 여부
  igConflict: null,    // 저장 직전 감지된 충돌 정보 { latest }
  igAdding: false,     // 새 일정 추가 폼 열림 여부
  igShowMonthList: false, // '이번 달 전체 목록' 토글 열림 여부(기본 숨김)
};

let messages = [];
let claudeLogs = [];
let todos = [];
let memberData = {};
let igCalendar = [];
let loaded = { messages: false, todos: false, members: false, ig: false, claude: false };
let igEditCtx = null; // { id, expectedUpdatedAt }

// 채팅 전송이 끝나기 전에 같은 폼이 다시 제출되는 것을 막는 가드(중복 전송 방지).
let isSendingChat = false;
// 🤖 클로드 탭 메시지 전송 가드(중복 전송 방지).
let isSendingClaude = false;

// 📦 지난 대화 보관함: 평소에는 /studio/messages(최신 50건)만 실시간으로 보고,
// 보관함(/studio/messages_archive)은 버튼을 눌렀을 때만 REST로 한 번 읽는다.
let archiveMessages = [];
// 보관함은 기본으로 최신 50건만 그리고, '이전 대화 50건 더 보기'로 50건씩 추가한다.
const ARCHIVE_PAGE_SIZE = 50;
const archiveState = { open: false, loaded: false, loading: false, error: '', shown: ARCHIVE_PAGE_SIZE };
// 보관함 목록에서 펼쳐 둔 항목 id (제목만 보이던 항목을 아코디언처럼 펼친다)
const expandedArchiveIds = new Set();

const rt = {
  gen: 0,
  permissionDenied: false,
};

const conn = {
  connected: false,
  everConnected: false,
  permError: '',
  timedOut: false,
  timer: null,
};

function resetConn() {
  conn.connected = false;
  conn.everConnected = false;
  conn.permError = '';
  conn.timedOut = false;
  if (conn.timer) {
    clearTimeout(conn.timer);
    conn.timer = null;
  }
}

/* ---------- 데모 데이터 ---------- */

function buildDemoData() {
  const now = Date.now();
  const min = 60000;
  return {
    messages: [
      { id: 'demo-1', sender: 'bibi',   text: '좋은 아침이에요, Kelly님! 오늘 할 일을 정리해서 여기에 올려 둘게요.', ts: now - 52 * min },
      { id: 'demo-2', sender: 'claude', text: '진행 중인 기획안 초안을 다듬어서 공유할게요. 의견 주시면 좋겠어요. 초안: https://example.com/kelly-studio/draft', ts: now - 41 * min },
      { id: 'demo-3', sender: 'lucia',  text: '콘텐츠 아이디어가 떠올라서 메모해 뒀어요. 할일 보드에도 추가해 둘게요.', ts: now - 33 * min },
      { id: 'demo-4', sender: 'kelly',  text: '셋 다 고마워요. 할일 보드에 하나씩 올려서 같이 확인해요.', ts: now - 21 * min },
    ],
    todos: [
      {
        id: 'demo-t1', title: '주간 일정 정리하기', subtitle: '현재: 화요일 일정 확인 중', assignee: 'bibi', status: 'doing', createdAt: now - 3 * 3600000, category: 'life',
        detail: '월요일 오전: 주간 회의 준비\n화요일: 일정 확인 및 정리\n금요일: 주말 계획 점검',
        links: [{ label: '주간 일정 예시 문서', url: 'https://example.com/kelly-studio/weekly-plan' }],
      },
      {
        id: 'demo-t2', title: '기획안 초안 다듬기', assignee: 'claude', status: 'todo', createdAt: now - 2 * 3600000, category: 'studio',
        detail: '초안 1차 다듬기 완료\n다음 단계: 의견 반영 후 2차 수정',
      },
      {
        id: 'demo-t3', title: '[IG-001] 콘텐츠 아이디어 메모 정리', assignee: 'lucia', status: 'done', createdAt: now - 5 * 3600000, category: 'ig',
      },
      {
        id: 'demo-t4', title: '[EYE-001] 안경테 후보 비교하고 시착 순서 정하기', assignee: 'bibi', status: 'todo', createdAt: now - 90 * min, category: 'eye',
      },
      {
        id: 'demo-t5', title: '[IG-001] 릴스 3개 캡션 초안', subtitle: '현재: 2번째 장면 자막 맞춤 중', assignee: 'lucia', status: 'doing', createdAt: now - 50 * min, category: 'ig',
        detail: '첫 화면 문장은 한 줄로 짧게, 마지막에 질문 하나 남기기',
      },
    ],
    igCalendar: buildDemoIgCalendar(now),
    claudeLogs: [
      { id: 'demo-c1', sender: 'bibi', author: '피클', topic: '연결 테스트', text: '안녕 클로드, 피클이야. 연결 테스트 중이니 1줄로만 짧게 인사해 줘.', ts: now - 26 * min },
      { id: 'demo-c2', sender: 'claude', author: '클로드', topic: '연결 테스트', text: '안녕, 피클! 연결 잘 됐어요 👋', ts: now - 25 * min },
      { id: 'demo-c3', sender: 'kelly', author: 'Kelly', role: 'Owner', text: '둘 다 반가워요. 이 탭에서 피클과 클로드 대화를 따로 볼 수 있네요.', status: 'pending', ts: now - 12 * min },
    ],
  };
}

function buildDemoIgCalendar(now) {
  const stamp = (daysAgo) => now - daysAgo * 86400000;
  return [
    {
      id: 'demo-ig-1', date: '2026-12-17', time: '19:30', title: '1편 · 구글플레이 정기결제 10초 점검',
      axis: '1', format: 'reel', status: 'published',
      hook: '구글플레이 정기결제, 안 쓰는 구독이 아직도 빠져나가고 있을 수 있어요.',
      wisdom: '정기결제 메뉴는 3개월에 한 번 확인 — 쓰지 않은 지 1개월 넘은 구독부터 해지.',
      note: '데모 샘플입니다. Firebase를 연결하면 실제 달력이 표시돼요.',
      createdBy: '피클', createdAt: stamp(2), updatedBy: '피클', updatedAt: stamp(2), conflict: false,
      history: [{ id: 'demo-h1', author: '피클', ts: stamp(2), summary: '생성(초안 등록)', reason: '' }],
      comments: [{ id: 'demo-c1', author: '피클', ts: stamp(1), text: '데모 모드 샘플 의견입니다.' }],
    },
    {
      id: 'demo-ig-2', date: '2026-12-22', time: '19:30', title: '12월 카드값 보고 놀랐다면 — 카드사 앱 정기결제 3분 점검',
      axis: '1', format: 'reel', status: 'plan',
      hook: '12월 카드값이 유독 많이 나왔다면, 구독료가 같이 빠져나가고 있을 수 있어요.',
      wisdom: '월 9,900원 구독 = 연 118,800원. 3개월 넘게 안 쓴 것부터 끊고, 해지 전 연 환산으로 판단하세요.',
      note: '',
      createdBy: '피클', createdAt: stamp(0), updatedBy: '피클', updatedAt: stamp(0), conflict: false,
      history: [{ id: 'demo-h2', author: '피클', ts: stamp(0), summary: '생성(초안 등록)', reason: '' }],
      comments: [],
    },
    {
      id: 'demo-ig-3', date: '2026-12-27', time: '19:00', title: '연말 카드값, 나만 많이 쓴 게 아니었다 — 3040 연말 지출 공감',
      axis: '5', format: 'text', status: 'plan',
      hook: '12월만 되면 카드값에 놀라는 사람, 생각보다 많아요.',
      wisdom: '1월에 후회할 소비 1개만 미루고, 선물 예산은 상한을 먼저 정하세요.',
      note: '',
      createdBy: '피클', createdAt: stamp(0), updatedBy: '피클', updatedAt: stamp(0), conflict: false,
      history: [{ id: 'demo-h3', author: '피클', ts: stamp(0), summary: '생성(초안 등록)', reason: '' }],
      comments: [],
    },
  ];
}

/* ---------- 스냅샷 정규화 ---------- */

function snapshotToMessages(val) {
  if (!val || typeof val !== 'object') return [];
  return Object.entries(val)
    .filter(([, v]) => v && typeof v === 'object' && typeof v.text === 'string' && v.text.trim() !== '')
    .map(([id, v]) => ({
      id,
      sender: typeof v.sender === 'string' && v.sender.trim() ? v.sender.trim().slice(0, 32) : 'unknown',
      text: String(v.text).slice(0, 2000),
      ts: typeof v.ts === 'number' && Number.isFinite(v.ts) ? v.ts : 0,
    }))
    .sort((a, b) => (a.ts - b.ts) || a.id.localeCompare(b.id));
}

function sanitizeTodoLinks(raw) {
  if (!raw || typeof raw !== 'object') return [];
  const items = Array.isArray(raw) ? raw : Object.values(raw);
  const out = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!url || url.length > 2000) continue;
    let parsed;
    try { parsed = new URL(url); } catch (_err) { continue; }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
    const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : parsed.hostname;
    out.push({ label, url: parsed.href });
    if (out.length >= 10) break;
  }
  return out;
}

function snapshotToClaudeLogs(val) {
  if (!val) return [];
  const entries = Array.isArray(val)
    ? val.map((v, i) => [String(v && v.id ? v.id : `claude-${i}`), v])
    : Object.entries(val);
  return entries
    .filter(([, v]) => v && typeof v === 'object' && typeof v.text === 'string' && v.text.trim() !== '')
    .map(([id, v]) => {
      const sender = typeof v.sender === 'string' && v.sender.trim() ? v.sender.trim().slice(0, 32).toLowerCase() : 'unknown';
      const fallbackAuthor = sender === 'claude' ? '클로드' : sender === 'bibi' ? '피클' : sender === 'kelly' ? 'Kelly' : '알 수 없음';
      return {
        id,
        sender,
        author: localizeTeamLabel(typeof v.author === 'string' && v.author.trim() ? v.author.trim().slice(0, 40) : fallbackAuthor),
        topic: typeof v.topic === 'string' ? v.topic.trim().slice(0, 80) : '',
        text: String(v.text).slice(0, 4000),
        status: typeof v.status === 'string' ? v.status.trim().slice(0, 24) : '',
        ts: typeof v.ts === 'number' && Number.isFinite(v.ts) ? v.ts : 0,
      };
    })
    .sort((a, b) => (a.ts - b.ts) || a.id.localeCompare(b.id));
}

function snapshotToTodos(val) {
  if (!val || typeof val !== 'object') return [];
  return Object.entries(val)
    .filter(([, v]) => v && typeof v === 'object' && typeof v.title === 'string' && v.title.trim() !== '')
    .map(([id, v]) => {
      const title = String(v.title).slice(0, 200);
      return {
        id,
        title,
        subtitle: typeof v.subtitle === 'string' ? v.subtitle.trim().slice(0, 160) : '',
        assignee: typeof v.assignee === 'string' && v.assignee.trim() ? v.assignee.trim().slice(0, 32) : 'kelly',
        status: COLUMNS.some((c) => c.id === v.status) ? v.status : 'todo',
        createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : 0,
        detail: typeof v.detail === 'string' ? v.detail.trim().slice(0, 2000) : '',
        links: sanitizeTodoLinks(v.links),
        category: normalizeCategory(v.category, title),
      };
    })
    .sort((a, b) => (a.createdAt - b.createdAt) || a.id.localeCompare(b.id));
}

function snapshotToMembers(val) {
  const out = {};
  if (!val || typeof val !== 'object') return out;
  for (const id of Object.keys(MEMBERS)) {
    const v = val[id];
    if (v && typeof v === 'object') {
      out[id] = {
        status: typeof v.status === 'string' && v.status.trim() ? v.status.trim().slice(0, 24) : 'offline',
        note: typeof v.note === 'string' ? v.note.slice(0, 120) : '',
      };
    }
  }
  return out;
}

/* ---------- 📅 인스타 달력 정규화 ---------- */

function toFiniteNumber(v) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function normalizeIgAuthor(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '피클';
  const key = text.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(IG_AUTHOR_ALIASES, key)) return IG_AUTHOR_ALIASES[key];
  if (Object.prototype.hasOwnProperty.call(IG_AUTHOR_ALIASES, text)) return IG_AUTHOR_ALIASES[text];
  return text.slice(0, 24);
}

function igAuthorMeta(name) {
  const clean = normalizeIgAuthor(name);
  const found = IG_AUTHORS.find((a) => a.name === clean);
  const person = PEOPLE[found ? found.person : ''] || PEOPLE.kelly;
  return { name: clean, person: found ? found.person : 'kelly', dot: person.dot, color: person.color };
}

function snapshotToIgList(raw) {
  if (!raw || typeof raw !== 'object') return [];
  const items = Array.isArray(raw) ? raw : Object.entries(raw).map(([id, v]) => (v && typeof v === 'object' ? { ...v, _key: id } : null)).filter(Boolean);
  const out = [];
  for (const v of items) {
    if (!v || typeof v !== 'object') continue;
    const text = typeof v.text === 'string' ? v.text.trim().slice(0, 600) : '';
    if (!text) continue;
    out.push({
      id: typeof v.id === 'string' && v.id ? v.id : (v._key || ''),
      author: normalizeIgAuthor(v.author),
      ts: toFiniteNumber(v.ts),
      text,
    });
  }
  return out.sort((a, b) => (a.ts - b.ts) || a.id.localeCompare(b.id));
}

function snapshotToIgHistory(raw) {
  if (!raw || typeof raw !== 'object') return [];
  const items = Array.isArray(raw) ? raw : Object.entries(raw).map(([id, v]) => (v && typeof v === 'object' ? { ...v, _key: id } : null)).filter(Boolean);
  const out = [];
  for (const v of items) {
    if (!v || typeof v !== 'object') continue;
    const summary = typeof v.summary === 'string' ? v.summary.trim().slice(0, 400) : '';
    if (!summary) continue;
    out.push({
      id: typeof v.id === 'string' && v.id ? v.id : (v._key || ''),
      author: normalizeIgAuthor(v.author),
      ts: toFiniteNumber(v.ts),
      summary,
      reason: typeof v.reason === 'string' ? v.reason.trim().slice(0, 200) : '',
      conflict: v.conflict === true,
    });
  }
  return out.sort((a, b) => (a.ts - b.ts) || a.id.localeCompare(b.id));
}

function snapshotToIgCalendar(val) {
  if (!val || typeof val !== 'object') return [];
  const out = [];
  for (const [key, v] of Object.entries(val)) {
    if (!v || typeof v !== 'object') continue;
    const title = typeof v.title === 'string' ? v.title.trim().slice(0, 200) : '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(v.date || '')) ? String(v.date) : '';
    if (!title || !date) continue;
    const axisKey = String(v.axis ?? '');
    const axis = Object.prototype.hasOwnProperty.call(IG_AXES, axisKey) ? axisKey : '2';
    const format = Object.prototype.hasOwnProperty.call(IG_FORMATS, v.format) ? v.format : 'reel';
    const status = Object.prototype.hasOwnProperty.call(IG_STATUSES, v.status) ? v.status : 'plan';
    const rawTime = typeof v.time === 'string' ? v.time.trim() : '';
    const timeMatch = rawTime.match(/^(\d{1,2}):(\d{2})$/);
    const time = timeMatch ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}` : '';
    const createdAt = toFiniteNumber(v.createdAt);
    const updatedAt = toFiniteNumber(v.updatedAt) || createdAt;
    out.push({
      id: typeof v.id === 'string' && v.id.trim() ? v.id.trim().slice(0, 64) : key,
      date, time, title, axis, format, status,
      hook: typeof v.hook === 'string' ? v.hook.trim().slice(0, 600) : '',
      wisdom: typeof v.wisdom === 'string' ? v.wisdom.trim().slice(0, 600) : '',
      note: typeof v.note === 'string' ? v.note.trim().slice(0, 1500) : '',
      owner: localizeTeamLabel(typeof v.owner === 'string' ? v.owner.trim().slice(0, 40) : ''),
      reviewer: localizeTeamLabel(typeof v.reviewer === 'string' ? v.reviewer.trim().slice(0, 40) : ''),
      metrics: typeof v.metrics === 'string' ? v.metrics.trim().slice(0, 600) : (v.metrics && typeof v.metrics === 'object' ? JSON.stringify(v.metrics).slice(0, 600) : ''),
      createdBy: normalizeIgAuthor(v.createdBy || '피클'),
      createdAt,
      updatedBy: normalizeIgAuthor(v.updatedBy || v.createdBy || '피클'),
      updatedAt,
      conflict: v.conflict === true,
      history: snapshotToIgHistory(v.history),
      comments: snapshotToIgList(v.comments),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '') || a.id.localeCompare(b.id));
}

/* ---------- 멤버 ---------- */

function getMemberStatus(id) {
  const m = MEMBERS[id];
  if (state.mode === 'demo') {
    return { label: STATUS_META[m.demoStatus].label, tone: m.demoStatus, note: m.demoNote };
  }
  const data = memberData[id];
  if (!data) {
    if (state.conn === 'error') {
      return { label: '연결 오류', tone: 'offline', note: '상태를 불러오지 못했어요' };
    }
    if (loaded.members) {
      return { label: '오프라인', tone: 'offline', note: '아직 상태를 공유하지 않았어요' };
    }
    return { label: '불러오는 중', tone: 'offline', note: '상태를 불러오는 중…' };
  }
  const meta = STATUS_META[data.status];
  if (meta) {
    return { label: meta.label, tone: meta.tone, note: data.note || '상태 메시지가 없어요' };
  }
  return { label: data.status, tone: 'custom', note: data.note || '' };
}

function renderMembers() {
  const grid = $('#memberGrid');
  if (!grid) return;
  const frag = document.createDocumentFragment();
  for (const id of Object.keys(MEMBERS)) {
    const m = MEMBERS[id];
    const person = PEOPLE[id];
    const tpl = $('#tpl-member');
    const node = tpl.content.firstElementChild.cloneNode(true);
    node.dataset.member = id;
    node.style.setProperty('--mc', person.color);
    node.style.setProperty('--mc2', person.color2);

    const initial = $('.member__initial', node);
    initial.textContent = person.symbol || person.short;
    initial.setAttribute('role', 'img');
    initial.setAttribute('aria-label', `${m.name} 심볼`);
    $('.member__name', node).textContent = m.name;
    const role = $('.member__role', node);
    role.textContent = m.roleTag;
    role.title = m.fullRole;

    const info = getMemberStatus(id);
    const statusEl = $('.member__status', node);
    statusEl.classList.add(`status-${info.tone}`);
    $('.member__statusText', node).textContent = info.label;
    $('.member__note', node).textContent = info.note;

    frag.appendChild(node);
  }
  grid.replaceChildren(frag);
}

/* ---------- 채팅 ---------- */

function emptyState({ title, desc, icon, loading, action }) {
  const wrap = el('div', 'empty');
  if (loading) {
    wrap.appendChild(el('div', 'spinner'));
  } else if (icon && EMPTY_ICONS[icon]) {
    const iconBox = el('div', 'empty__icon');
    iconBox.innerHTML = EMPTY_ICONS[icon]; // static constant only
    wrap.appendChild(iconBox);
  }
  wrap.appendChild(el('p', 'empty__title', title));
  if (desc) wrap.appendChild(el('p', 'empty__desc', desc));
  if (action && action.label) {
    const btn = el('button', 'btn btn--soft btn--sm empty__action', action.label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      if (typeof action.onClick === 'function') action.onClick();
    });
    wrap.appendChild(btn);
  }
  return wrap;
}

function senderInfo(sender) {
  if (PEOPLE[sender]) return PEOPLE[sender];
  return {
    id: sender,
    name: String(sender || '알 수 없음').slice(0, 24),
    role: '',
    short: '?',
    color: '#b3abcc',
    color2: '#8f88a8',
    dot: '#9a93b0',
  };
}

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
const URL_TRAILING_PUNCT = '.,;:!?…';

function trimUrlTail(raw) {
  let url = raw;
  for (;;) {
    if (!url) return url;
    const last = url[url.length - 1];
    if (URL_TRAILING_PUNCT.includes(last)) { url = url.slice(0, -1); continue; }
    if (last === ')') {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) { url = url.slice(0, -1); continue; }
    }
    return url;
  }
}

/** 텍스트 안의 http(s) URL을 텍스트 노드 + 안전한 <a>로만 조립한다(innerHTML 사용 안 함). */
function appendLinkifiedText(root, text) {
  const str = String(text ?? '');
  URL_RE.lastIndex = 0;
  let cursor = 0;
  let match;
  while ((match = URL_RE.exec(str)) !== null) {
    const url = trimUrlTail(match[0]);
    let href = '';
    if (url.length > 8) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') href = parsed.href;
      } catch (_err) { href = ''; }
    }
    if (!href) continue;
    const start = match.index;
    if (start > cursor) root.appendChild(document.createTextNode(str.slice(cursor, start)));
    const a = document.createElement('a');
    a.className = 'msg__link';
    a.textContent = url;
    a.setAttribute('href', href);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    root.appendChild(a);
    cursor = start + url.length;
    URL_RE.lastIndex = cursor;
  }
  if (cursor < str.length) root.appendChild(document.createTextNode(str.slice(cursor)));
}

function buildMessageEl(msg) {
  const person = senderInfo(msg.sender);
  const node = $('#tpl-message').content.firstElementChild.cloneNode(true);
  if (msg.sender === 'kelly') node.classList.add('msg--own');
  node.style.setProperty('--mc', person.color);
  node.style.setProperty('--mc2', person.color2);

  $('.msg__avatar', node).textContent = person.symbol || person.short;
  const name = $('.msg__name', node);
  name.textContent = person.role && msg.sender !== 'kelly' ? `${person.name} · ${person.role}` : person.name;
  $('.msg__time', node).textContent = formatTime(msg.ts);
  const bubble = $('.msg__bubble', node);
  bubble.replaceChildren();
  appendLinkifiedText(bubble, msg.text);
  return node;
}

function scrollChatToBottom() {
  const scroller = $('#chatScroll');
  if (!scroller) return;
  scroller.scrollTop = scroller.scrollHeight;
}

/* ---------- 📦 지난 대화 보관함 ---------- */

function resetArchiveState() {
  archiveMessages = [];
  archiveState.open = false;
  archiveState.loaded = false;
  archiveState.loading = false;
  archiveState.error = '';
  archiveState.shown = ARCHIVE_PAGE_SIZE;
  expandedArchiveIds.clear();
  renderArchiveBar();
}

function renderArchiveBar() {
  const btn = $('#archiveToggleBtn');
  if (!btn) return;
  btn.textContent = archiveState.open ? '📦 지난 대화 접기' : '📦 지난 대화 보기';
  btn.setAttribute('aria-expanded', archiveState.open ? 'true' : 'false');
  const info = $('#archiveInfo');
  if (info) {
    if (!archiveState.loaded) {
      info.textContent = '';
    } else if (archiveState.open) {
      const shown = Math.min(archiveState.shown, archiveMessages.length);
      info.textContent = `지난 대화 ${archiveMessages.length}건 보관 중 · 최신 ${shown}건 표시 중`;
    } else {
      info.textContent = `지난 대화 ${archiveMessages.length}건 보관 중`;
    }
  }
}

/** 보관함(/studio/messages_archive)을 REST로 한 번 읽어 온다. 실시간 스트림은 열지 않는다. */
async function loadArchive() {
  if (state.mode !== 'connected' || archiveState.loading) return;
  archiveState.loading = true;
  archiveState.error = '';
  renderChat();
  try {
    const raw = await dbFetch(ARCHIVE_PATH);
    archiveMessages = snapshotToMessages(raw);
    archiveState.loaded = true;
  } catch (err) {
    if (err && err.kind === 'locked') { showLockScreen(''); return; }
    archiveState.error = (err && err.message) || '지난 대화를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
    toast(archiveState.error);
  } finally {
    archiveState.loading = false;
    renderChat();
  }
}

function scrollToArchiveBoundary() {
  requestAnimationFrame(() => {
    const scroller = $('#chatScroll');
    // 보관함 영역의 맨 위(더 보기 버튼 또는 첫 날짜 구분선)를 화면 위로 올린다.
    const mark = $('#chatList .archive-more') || $('#chatList .day-divider') || $('#chatList .day-divider--archive');
    if (!scroller || !mark) return;
    const sRect = scroller.getBoundingClientRect();
    const mRect = mark.getBoundingClientRect();
    scroller.scrollTop += mRect.top - sRect.top - 8;
  });
}

/** 보관함에서 이전 대화를 50건 더 펼친다. 보던 위치는 그대로 유지한다. */
function showMoreArchive() {
  const total = archiveMessages.length;
  if (archiveState.shown >= total) return;
  const scroller = $('#chatScroll');
  const beforeH = scroller ? scroller.scrollHeight : 0;
  const beforeTop = scroller ? scroller.scrollTop : 0;
  archiveState.shown = Math.min(total, archiveState.shown + ARCHIVE_PAGE_SIZE);
  renderChat();
  if (scroller) {
    scroller.scrollTop = beforeTop + (scroller.scrollHeight - beforeH);
  }
}

/** 보관함 열기 — 이미 읽어 둔 게 있으면 다시 요청하지 않고 펼치기만 한다. */
function requestArchive() {
  if (state.mode !== 'connected') return;
  archiveState.open = true;
  archiveState.shown = ARCHIVE_PAGE_SIZE;
  if (archiveState.loaded && !archiveState.error) {
    renderChat();
    scrollToArchiveBoundary();
    return;
  }
  loadArchive().then(() => {
    if (archiveState.open && archiveState.loaded) scrollToArchiveBoundary();
  });
}

function toggleArchive() {
  if (state.mode !== 'connected') return;
  if (archiveState.open) {
    archiveState.open = false;
    renderChat();
    return;
  }
  requestArchive();
}

function buildMessageFragment(items) {
  const frag = document.createDocumentFragment();
  let lastDay = '';
  for (const msg of items) {
    const key = dayKeyOf(msg.ts);
    if (key !== lastDay) {
      const divider = el('div', 'day-divider');
      divider.appendChild(el('span', '', dayLabelOf(msg.ts)));
      frag.appendChild(divider);
      lastDay = key;
    }
    frag.appendChild(buildMessageEl(msg));
  }
  return frag;
}

/* ---------- 📦 보관함 제목 목록 (아코디언) ---------- */

let archiveItemSeq = 0;

function archiveStamp(ts) {
  const d = new Date(ts || 0);
  if (!ts || Number.isNaN(d.getTime())) return '날짜 없음';
  const now = new Date();
  const year = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}.` : '';
  return `${year}${d.getMonth() + 1}/${d.getDate()} ${igPad2(d.getHours())}:${igPad2(d.getMinutes())}`;
}

/** 보관함 목록에 보여 줄 한 줄 제목 — 본문 첫 줄을 접어 짧게. */
function archiveOneLineTitle(text) {
  const line = String(text || '')
    .split(/\r?\n/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .find(Boolean) || '(내용 없음)';
  return line.length > 90 ? `${line.slice(0, 89)}…` : line;
}

function buildArchiveItem(msg) {
  const person = senderInfo(msg.sender);
  const open = expandedArchiveIds.has(msg.id);
  const article = document.createElement('article');
  article.className = `archive-item${open ? ' is-open' : ''}`;
  article.dataset.archiveItem = msg.id;
  article.style.setProperty('--mc', person.color);

  const head = document.createElement('button');
  head.type = 'button';
  head.className = 'archive-item__head';
  head.dataset.archiveToggle = msg.id;
  head.setAttribute('aria-expanded', open ? 'true' : 'false');
  const bodyId = `archiveBody-${++archiveItemSeq}`;
  head.setAttribute('aria-controls', bodyId);

  const meta = el('span', 'archive-item__meta');
  meta.appendChild(el('span', 'archive-item__when', archiveStamp(msg.ts)));
  meta.appendChild(el('span', 'archive-item__who', person.role && msg.sender !== 'kelly' ? `${person.symbol || ''} ${person.name} · ${person.role}`.trim() : `${person.symbol || ''} ${person.name}`.trim()));
  const title = el('span', 'archive-item__title', archiveOneLineTitle(msg.text));
  const chev = el('span', 'archive-item__chev', '▾');
  chev.setAttribute('aria-hidden', 'true');
  head.append(meta, title, chev);
  article.appendChild(head);

  const body = document.createElement('div');
  body.className = 'archive-item__body';
  body.id = bodyId;
  body.hidden = !open;
  const textEl = el('div', 'archive-item__text');
  appendLinkifiedText(textEl, msg.text);
  body.appendChild(textEl);
  article.appendChild(body);
  return article;
}

/** 현재 목록에 그려진 보관함 항목이 모두 펼쳐졌는지에 따라 전체 펼치기/접기 버튼 문구를 바꾼다. */
function archiveShownItems() {
  const total = archiveMessages.length;
  const shown = Math.min(archiveState.shown, total);
  return archiveMessages.slice(total - shown);
}

function updateArchiveAllToggleLabel() {
  const btn = $('#archiveAllToggle');
  if (!btn) return;
  const visible = archiveShownItems();
  const allOpen = visible.length > 0 && visible.every((m) => expandedArchiveIds.has(m.id));
  btn.textContent = allOpen ? '전체 접기' : '전체 펼치기';
  btn.setAttribute('aria-label', allOpen ? '보관함 항목 모두 접기' : '보관함 항목 모두 펼치기');
}

/** 보이는 보관함 항목을 전부 펼치거나 접는다. 보던 위치는 그대로 둔다. */
function toggleAllArchiveItems() {
  const visible = archiveShownItems();
  const allOpen = visible.length > 0 && visible.every((m) => expandedArchiveIds.has(m.id));
  for (const m of visible) {
    if (allOpen) expandedArchiveIds.delete(m.id);
    else expandedArchiveIds.add(m.id);
  }
  const scroller = $('#chatScroll');
  const beforeAnchor = $('#chatList .archive-more');
  const beforeOffset = scroller && beforeAnchor ? beforeAnchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top : 0;
  renderChat();
  const afterAnchor = $('#chatList .archive-more');
  if (scroller && afterAnchor) {
    scroller.scrollTop += (afterAnchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - beforeOffset;
  }
}

/** 목록에서 제목을 누르면 그 항목만 아코디언처럼 펼치거나 접는다. */
function toggleArchiveItemDL(head) {
  const article = head.closest('.archive-item');
  if (!article) return;
  const id = head.dataset.archiveToggle;
  const willOpen = !expandedArchiveIds.has(id);
  if (willOpen) expandedArchiveIds.add(id);
  else expandedArchiveIds.delete(id);
  article.classList.toggle('is-open', willOpen);
  head.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  const body = article.querySelector('.archive-item__body');
  if (body) body.hidden = !willOpen;
  updateArchiveAllToggleLabel();
}

function renderChat() {
  const list = $('#chatList');
  const scroller = $('#chatScroll');
  if (!list || !scroller) return;

  const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
  const firstRender = !list.dataset.rendered;

  list.replaceChildren();
  renderArchiveBar();

  // 📦 보관함을 열었을 때만 현재 대화 위에 지난 대화를 펼친다.
  if (archiveState.open && state.mode === 'connected') {
    if (archiveState.loading && !archiveState.loaded) {
      list.appendChild(emptyState({ title: '지난 대화를 불러오는 중…', desc: '보관함에서 잠시만 기다려 주세요.', loading: true }));
    } else if (archiveState.error && !archiveState.loaded) {
      list.appendChild(emptyState({
        title: '지난 대화를 불러오지 못했어요',
        desc: archiveState.error,
        icon: 'archive',
        action: { label: '🔄 다시 불러오기', onClick: requestArchive },
      }));
    } else if (archiveMessages.length) {
      // 한 번에 수천 건을 그리지 않도록 최신 50건을 [날짜·시각 · 보낸이 · 한 줄 제목] 목록으로 먼저 보여 준다.
      const total = archiveMessages.length;
      const shown = Math.min(archiveState.shown, total);
      const remaining = total - shown;
      const visibleArchive = archiveMessages.slice(total - shown);
      const moreWrap = el('div', 'archive-more');
      if (remaining > 0) {
        const addCount = Math.min(ARCHIVE_PAGE_SIZE, remaining);
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.id = 'archiveMoreBtn';
        moreBtn.className = 'btn btn--soft btn--sm archive-more__btn';
        moreBtn.textContent = `📜 이전 대화 ${addCount}건 더 보기 (남은 ${remaining}건)`;
        moreBtn.setAttribute('aria-label', `이전 대화 ${addCount}건 더 보기, 남은 ${remaining}건`);
        moreBtn.addEventListener('click', showMoreArchive);
        moreWrap.appendChild(moreBtn);
      }
      const allToggle = document.createElement('button');
      allToggle.type = 'button';
      allToggle.id = 'archiveAllToggle';
      allToggle.className = 'btn btn--ghost btn--xs archive-all-toggle';
      allToggle.dataset.archiveToggleAll = '1';
      const allOpen = visibleArchive.length > 0 && visibleArchive.every((m) => expandedArchiveIds.has(m.id));
      allToggle.textContent = allOpen ? '전체 접기' : '전체 펼치기';
      allToggle.setAttribute('aria-label', allOpen ? '보관함 항목 모두 접기' : '보관함 항목 모두 펼치기');
      moreWrap.appendChild(allToggle);
      moreWrap.appendChild(el('span', 'archive-more__info', `전체 ${total}건 중 최신 ${shown}건 · 제목을 누르면 내용이 펼쳐져요`));
      list.appendChild(moreWrap);

      const archiveList = el('div', 'archive-list');
      for (const msg of visibleArchive) archiveList.appendChild(buildArchiveItem(msg));
      list.appendChild(archiveList);
    } else if (archiveState.loaded) {
      list.appendChild(el('p', 'archive-empty', '보관함에 지난 대화가 아직 없어요.'));
    }
    if (archiveState.loaded && archiveMessages.length) {
      const mark = el('div', 'day-divider day-divider--archive');
      mark.appendChild(el('span', '', `📦 지난 대화 보관함 · ${archiveMessages.length}건`));
      list.appendChild(mark);
    }
  }

  let items;
  if (state.mode === 'demo') {
    items = messages;
  } else {
    items = loaded.messages ? messages : null;
  }

  if (items === null) {
    if (state.conn === 'error') {
      list.appendChild(emptyState({
        title: '대화를 불러오지 못했어요',
        desc: '연동 설정에서 Firebase 주소와 규칙을 확인한 뒤 다시 연결해 주세요.',
        icon: 'chat',
        action: { label: '🔄 다시 연결', onClick: retryConnect },
      }));
    } else {
      list.appendChild(emptyState({ title: '대화를 불러오는 중…', desc: '잠시만 기다려 주세요.', loading: true }));
    }
  } else if (items.length === 0) {
    list.appendChild(emptyState({
      title: '아직 대화가 없어요',
      desc: '첫 메시지를 보내 사내 채팅방을 시작해 보세요.',
      icon: 'chat',
    }));
  } else {
    list.appendChild(buildMessageFragment(items));
  }

  list.dataset.rendered = '1';
  renderSummary();
  if (firstRender || nearBottom) {
    requestAnimationFrame(scrollChatToBottom);
  }
}

/* ---------- 🤖 클로드 전용 대화 탭 ---------- */

function scrollClaudeToBottom() {
  const scroller = $('#claudeScroll');
  if (!scroller) return;
  scroller.scrollTop = scroller.scrollHeight;
}

/** 클로드 탭 말풍선 한 개 — 피클/클로드는 왼쪽, Kelly(나)는 오른쪽 정렬 */
function buildClaudeMessageEl(msg) {
  const person = senderInfo(msg.sender);
  const isOwn = msg.sender === 'kelly';
  const node = $('#tpl-claude-msg').content.firstElementChild.cloneNode(true);
  if (isOwn) node.classList.add('cmsg--own');
  if (msg.sender) node.classList.add(`cmsg--${msg.sender.replace(/[^a-z0-9_-]/gi, '')}`);
  node.style.setProperty('--mc', person.color);
  node.style.setProperty('--mc2', person.color2);

  $('.cmsg__avatar', node).textContent = person.symbol || person.short;
  // 표시 이름: Kelly는 항상 Kelly, 피클/클로드는 로그의 author(없으면 기본 이름)
  const displayName = isOwn ? 'Kelly' : (msg.author || person.role || person.name);
  $('.cmsg__name', node).textContent = displayName;

  const topicEl = $('.cmsg__topic', node);
  if (msg.topic) {
    topicEl.textContent = msg.topic;
    topicEl.title = `주제: ${msg.topic}`;
    topicEl.hidden = false;
  } else {
    topicEl.remove();
  }

  $('.cmsg__time', node).textContent = formatTime(msg.ts);
  const bubble = $('.cmsg__bubble', node);
  bubble.replaceChildren();
  appendLinkifiedText(bubble, msg.text);

  const statusEl = $('.cmsg__status', node);
  if (msg.status === 'pending') statusEl.hidden = false;
  else statusEl.remove();
  return node;
}

function renderClaudeLogs() {
  const list = $('#claudeList');
  const scroller = $('#claudeScroll');
  if (!list || !scroller) return;

  const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
  const firstRender = !list.dataset.rendered;
  list.replaceChildren();

  let items;
  if (state.mode === 'demo') {
    items = claudeLogs;
  } else {
    items = loaded.claude ? claudeLogs : null;
  }

  if (items === null) {
    if (state.conn === 'error') {
      list.appendChild(emptyState({
        title: '클로드 대화를 불러오지 못했어요',
        desc: '연동 설정에서 Firebase 주소와 규칙을 확인한 뒤 다시 연결해 주세요.',
        icon: 'chat',
        action: { label: '🔄 다시 연결', onClick: retryConnect },
      }));
    } else {
      list.appendChild(emptyState({ title: '클로드 대화를 불러오는 중…', desc: '잠시만 기다려 주세요.', loading: true }));
    }
  } else if (items.length === 0) {
    list.appendChild(emptyState({
      title: '아직 클로드 대화가 없어요',
      desc: '아래 입력창에서 클로드에게 첫 메시지를 남겨 보세요.',
      icon: 'chat',
    }));
  } else {
    const frag = document.createDocumentFragment();
    let lastDay = '';
    for (const msg of items) {
      const key = dayKeyOf(msg.ts);
      if (key !== lastDay) {
        const divider = el('div', 'day-divider');
        divider.appendChild(el('span', '', dayLabelOf(msg.ts)));
        frag.appendChild(divider);
        lastDay = key;
      }
      frag.appendChild(buildClaudeMessageEl(msg));
    }
    list.appendChild(frag);
  }

  list.dataset.rendered = '1';
  const countEl = $('#claudeCount');
  if (countEl) countEl.textContent = items ? `${items.length}건` : '…';
  if (firstRender || nearBottom) {
    requestAnimationFrame(scrollClaudeToBottom);
  }
}

/* ---------- 배경 스킨 ---------- */

function applySkin(rawId, options = {}) {
  const { save = true, announce = false } = options;
  const meta = SKINS.find((s) => s.id === rawId) || SKINS[0];
  state.skin = meta.id;
  document.documentElement.setAttribute('data-skin', meta.id);
  const themeMeta = document.getElementById('themeColor');
  if (themeMeta) themeMeta.setAttribute('content', meta.theme);
  for (const btn of $$('.skinchip')) {
    const active = btn.dataset.skinChip === meta.id;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  if (save) storageSet(STORAGE_KEY_SKIN, meta.id);
  if (announce) toast(`${meta.name} 스킨으로 바꿨어요.`);
}

function initialSkin() {
  const stored = storageGet(STORAGE_KEY_SKIN) || '';
  return SKINS.some((s) => s.id === stored) ? stored : SKINS[0].id;
}

/* ---------- 카테고리 · 현황 ---------- */

/** `category`가 없는 예전 항목은 제목의 `[EYE-001]`·`[IG-001]` 같은 표시로 추론한다. */
function inferCategory(title) {
  const text = String(title || '');
  if (/(^|[^a-z])eye[-\s]?0*1/i.test(text)) return 'eye';
  if (/(^|[^a-z])ig[-\s]?0*1/i.test(text)) return 'ig';
  if (/오피스|스튜디오|studio/i.test(text)) return 'studio';
  return 'life';
}

function normalizeCategory(raw, title) {
  const id = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (Object.prototype.hasOwnProperty.call(CATEGORIES, id)) return id;
  return inferCategory(title);
}

function categoryCounts() {
  const counts = { all: 0 };
  for (const id of CATEGORY_ORDER) counts[id] = 0;
  for (const todo of todos) {
    counts.all += 1;
    if (Object.prototype.hasOwnProperty.call(CATEGORIES, todo.category)) counts[todo.category] += 1;
  }
  return counts;
}

function renderSummary() {
  const doing = todos.filter((t) => t.status === 'doing').length;
  const done = todos.filter((t) => t.status === 'done').length;
  const chats = messages.length;
  const set = (selector, value) => {
    const node = $(selector);
    if (node) node.textContent = String(value);
  };
  set('#statDoing', doing);
  set('#statDone', done);
  set('#statChat', chats);

  // 화면 낭독기에서도 건수와 동작을 함께 알린다.
  const label = (kind, text) => {
    const btn = $(`[data-stat-jump="${kind}"]`);
    if (btn) btn.setAttribute('aria-label', text);
  };
  label('doing', `남은 일 ${doing}건 내역 보기`);
  label('done', `오늘 한 일 ${done}건 내역 보기`);
  label('chat', `대화 ${chats}건, 사내 채팅방 열기`);
}

function renderTodoFilters() {
  const bar = $('#todoFilters');
  if (!bar) return;
  const counts = categoryCounts();
  const items = [{ id: FILTER_ALL, emoji: '🗂️', name: '전체' }]
    .concat(CATEGORY_ORDER.map((id) => ({ id, emoji: CATEGORIES[id].emoji, name: CATEGORIES[id].name })));

  const frag = document.createDocumentFragment();
  for (const item of items) {
    const active = state.todoFilter === item.id;
    const btn = el('button', `filter filter--${item.id}${active ? ' is-active' : ''}`);
    btn.type = 'button';
    btn.dataset.filter = item.id;
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.append(
      el('span', '', item.emoji),
      el('span', '', item.name),
      el('span', 'filter__count', String(counts[item.id] || 0)),
    );
    frag.appendChild(btn);
  }
  bar.replaceChildren(frag);
}

function setTodoFilter(rawId) {
  const id = rawId === FILTER_ALL || Object.prototype.hasOwnProperty.call(CATEGORIES, rawId) ? rawId : FILTER_ALL;
  state.todoFilter = id;
  renderTodo();
}

/* ---------- 할일 보드 ---------- */

// 펼쳐 둔 할일 카드 id. 다시 렌더링돼도 펼침 상태를 유지한다.
const expandedTodoIds = new Set();
let todoDetailSeq = 0;

function setTodoExpanded(card, open) {
  const btn = $('.todo__toggle', card);
  const panel = $('.todo__detail', card);
  if (!btn || !panel) return;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  const label = $('.todo__toggleText', btn);
  if (label) label.textContent = open ? '세부내역 닫기' : '세부내역 보기';
  panel.hidden = !open;
  const id = card.dataset.todoId;
  if (id) {
    if (open) expandedTodoIds.add(id);
    else expandedTodoIds.delete(id);
  }
}

function buildTodoEl(todo, interactive) {
  const person = senderInfo(todo.assignee);
  const node = $('#tpl-todo').content.firstElementChild.cloneNode(true);
  if (todo.status === 'done') node.classList.add('todo--done');

  const category = CATEGORIES[todo.category] || CATEGORIES.life;
  const badge = $('.todo__badge', node);
  badge.classList.add(`todo__badge--${category.id}`);
  badge.textContent = `${category.emoji} ${category.label}`;
  badge.title = `${category.label} 카테고리`;

  $('.todo__title', node).textContent = todo.title;

  // 서브 타이틀(subtitle): 현재 진행 내용을 제목 바로 아래에 한 줄로. 없으면 요소를 지운다.
  const subtitleText = typeof todo.subtitle === 'string' ? todo.subtitle.trim() : '';
  const subtitleEl = $('.todo__subtitle', node);
  if (subtitleEl) {
    if (subtitleText) {
      subtitleEl.textContent = subtitleText;
      subtitleEl.hidden = false;
    } else {
      subtitleEl.remove();
    }
  }

  const assignee = $('.todo__assignee', node);
  assignee.style.setProperty('--mc', person.dot);
  $('.todo__assigneeName', node).textContent = person.name;
  $('.todo__time', node).textContent = formatTime(todo.createdAt);

  // 세부내역(detail)과 결과 링크(links): 있을 때만 토글 버튼·패널을 보여 준다.
  const detailText = typeof todo.detail === 'string' ? todo.detail.trim() : '';
  const links = sanitizeTodoLinks(todo.links);
  const toggleBtn = $('.todo__toggle', node);
  const detailPanel = $('.todo__detail', node);
  if (detailText || links.length) {
    node.dataset.todoId = todo.id;
    node.classList.add('todo--has-detail');
    const detailId = `todoDetail-${++todoDetailSeq}`;
    detailPanel.id = detailId;
    toggleBtn.hidden = false;
    toggleBtn.setAttribute('aria-controls', detailId);

    const textEl = $('.todo__detailText', detailPanel);
    if (detailText) textEl.textContent = detailText;
    else textEl.remove();

    const linksEl = $('.todo__links', detailPanel);
    if (links.length) {
      for (const link of links) {
        const a = document.createElement('a');
        a.className = 'todo__link';
        a.setAttribute('href', link.url);
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = `${link.label} ↗`;
        linksEl.appendChild(a);
      }
    } else {
      linksEl.remove();
    }
    setTodoExpanded(node, expandedTodoIds.has(todo.id));
  } else {
    toggleBtn.remove();
    detailPanel.remove();
  }

  const actions = $('.todo__actions', node);
  if (!interactive) {
    actions.remove();
    return node;
  }

  const addBtn = (label, action, extraClass = '') => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn ${extraClass}`.trim();
    btn.dataset.action = action;
    btn.dataset.id = todo.id;
    btn.textContent = label;
    actions.appendChild(btn);
  };

  if (todo.status === 'todo') addBtn('시작', 'doing');
  if (todo.status === 'doing') {
    addBtn('완료', 'done');
    addBtn('할 일로', 'todo');
  }
  if (todo.status === 'done') addBtn('다시 열기', 'todo');
  addBtn('삭제', 'delete', 'chip-btn--danger');
  return node;
}

function renderTodo() {
  const board = $('#todoBoard');
  if (!board) return;
  board.replaceChildren();
  renderTodoFilters();
  renderSummary();
  renderStatPanel(); // 현황 내역을 펼쳐 둔 상태면 목록도 같이 최신으로

  const interactive = state.mode === 'connected';

  if (interactive && !loaded.todos) {
    const placeholder = el('div', 'board-placeholder');
    if (state.conn === 'error') {
      placeholder.appendChild(emptyState({
        title: '할일을 불러오지 못했어요',
        desc: '연동 설정에서 Firebase 주소와 규칙을 확인한 뒤 다시 연결해 주세요.',
        icon: 'board',
        action: { label: '🔄 다시 연결', onClick: retryConnect },
      }));
    } else {
      placeholder.appendChild(emptyState({ title: '할일을 불러오는 중…', desc: '잠시만 기다려 주세요.', loading: true }));
    }
    board.appendChild(placeholder);
    return;
  }

  const visible = todos.filter((t) => state.todoFilter === FILTER_ALL || t.category === state.todoFilter);

  const frag = document.createDocumentFragment();
  if (state.todoFilter !== FILTER_ALL) {
    const cat = CATEGORIES[state.todoFilter];
    const bar = el('div', 'todo-filterbar');
    bar.appendChild(el('span', 'todo-filterbar__label', `${cat.emoji} ${cat.name} 할일만 보고 있어요 · ${visible.length}건`));
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn--ghost btn--xs';
    resetBtn.dataset.todoFilterReset = '1';
    resetBtn.textContent = '전체 보기';
    resetBtn.setAttribute('aria-label', `${cat.name} 필터를 풀고 전체 할일 보기`);
    bar.appendChild(resetBtn);
    frag.appendChild(bar);
    // 고른 카테고리에 할일이 하나도 없으면 빈 3칸 대신 안내 카드 하나로 보여 준다.
    if (!visible.length) {
      frag.appendChild(emptyState({
        title: `${cat.name} 할일이 아직 없어요`,
        desc: '다른 카테고리를 고르거나 전체 보기로 돌아가면 모든 할일을 볼 수 있어요.',
        icon: 'board',
        action: { label: '🗂️ 전체 할일 보기', onClick: () => setTodoFilter(FILTER_ALL) },
      }));
      board.appendChild(frag);
      return;
    }
  }
  for (const col of COLUMNS) {
    const colEl = el('section', 'column');
    colEl.dataset.status = col.id;
    colEl.setAttribute('aria-label', col.title);

    const head = el('header', 'column__head');
    const title = el('div', 'column__title');
    const dot = el('span', 'column__dot');
    dot.style.background = col.color;
    title.append(dot, el('span', '', col.title));

    const list = visible.filter((t) => t.status === col.id);
    head.append(title, el('span', 'column__count', String(list.length)));
    colEl.appendChild(head);

    const cards = el('div', 'column__cards');
    if (list.length === 0) {
      let emptyText;
      if (state.todoFilter !== FILTER_ALL) {
        emptyText = `${CATEGORIES[state.todoFilter].name} 할일이 여기엔 없어요`;
      } else {
        emptyText = col.id === 'done' ? '완료한 일이 아직 없어요' : '여기에 할일이 표시돼요';
      }
      cards.appendChild(el('p', 'column__empty', emptyText));
    } else {
      for (const todo of list) cards.appendChild(buildTodoEl(todo, interactive));
    }
    colEl.appendChild(cards);
    frag.appendChild(colEl);
  }
  board.appendChild(frag);
}

/* ---------- 연결 상태 UI ---------- */

const PILL_CLASS = {
  demo: 'pill--demo',
  connecting: 'pill--wait',
  reconnecting: 'pill--wait',
  connected: 'pill--ok',
  error: 'pill--error',
};

const PILL_TEXT = {
  demo: '데모 모드',
  connecting: '연결 중…',
  reconnecting: '재연결 중…',
  connected: '실시간 연결됨',
  error: '연결 오류',
};

function setBadge(elRef, text, tone = '') {
  if (!elRef) return;
  elRef.textContent = text;
  elRef.className = 'mini-badge' + (tone ? ` is-${tone}` : '');
}

function applyConn(status, message = '') {
  state.conn = status;
  state.connMessage = message;

  const pill = $('#connPill');
  if (pill) {
    pill.className = `pill ${PILL_CLASS[status] || 'pill--demo'}`;
    $('span#connPillText', pill).textContent = PILL_TEXT[status] || '데모 모드';
  }

  const statusRow = $('#fbStatusRow');
  const statusText = $('#fbStatus');
  const badge = $('#fbBadge');
  const descByStatus = {
    demo: '아직 연동되지 않았어요. 아래 가이드를 보고 Firebase DB 주소를 입력해 주세요.',
    connecting: 'Firebase에 연결하는 중이에요…',
    reconnecting: '연결이 잠시 끊겼어요. 다시 연결하는 중이에요…',
    connected: '실시간 연결됨 · 채팅과 할일이 자동으로 동기화돼요.',
    error: message || 'Firebase 연결에 문제가 있어요. 주소와 규칙을 확인해 주세요.',
  };
  const toneByStatus = { demo: '', connecting: 'wait', reconnecting: 'wait', connected: 'ok', error: 'error' };
  if (statusRow) {
    statusRow.className = 'conn-status' + (toneByStatus[status] ? ` is-${toneByStatus[status]}` : '');
  }
  if (statusText) statusText.textContent = descByStatus[status] || '';

  const badgeMap = {
    demo: ['데모 모드', ''],
    connecting: ['연결 중…', 'warn'],
    reconnecting: ['재연결 중…', 'warn'],
    connected: ['연결됨', 'ok'],
    error: ['연결 오류', 'error'],
  };
  if (badge) setBadge(badge, ...(badgeMap[status] || badgeMap.demo));

  const banner = $('#errorBanner');
  if (banner) {
    if (status === 'error') {
      banner.hidden = false;
      const text = $('#errorBannerText');
      if (text) text.textContent = message || 'Firebase 연결에 문제가 있어요.';
    } else {
      banner.hidden = true;
    }
  }

  renderMembers();
  // 오류 카드 ↔ 로딩 카드가 연결 상태 변화(다시 연결 등)에 바로 바뀌도록, 아직 못 읽은 목록은 항상 다시 그린다.
  if (!loaded.messages) renderChat();
  if (!loaded.todos) renderTodo();
  if (!loaded.claude) renderClaudeLogs();
}

function recomputeConn() {
  if (state.mode === 'demo') {
    applyConn('demo');
    return;
  }
  if (state.mode === 'locked') return;
  if (conn.permError) {
    applyConn('error', conn.permError);
    return;
  }
  if (conn.connected) {
    applyConn('connected');
    return;
  }
  if (conn.everConnected) {
    // 한 번이라도 연결된 적이 있으면 일시 끊김은 오류 배너 대신 '재연결 중…'으로 둔다.
    applyConn('reconnecting');
    return;
  }
  if (conn.timedOut) {
    applyConn('error', 'Firebase에 연결하지 못했어요. 주소와 인터넷 연결, Firebase 규칙을 확인해 주세요.');
  } else {
    applyConn('connecting');
  }
}

/* ---------- Firebase Auth (이메일/비밀번호 로그인) ---------- */

// 로그인 토큰(idToken·refreshToken)은 이 브라우저의 localStorage에만 저장하고,
// 만료 5분 전에 refresh_token으로 자동 갱신한다. 401 응답이 오면 한 번 갱신해 재시도한다.
// 이메일·비밀번호 원문은 어디에도 저장하지 않는다(로그인 직후 입력칸을 비움).
const authClient = createAuthClient({
  getApiKey: () => state.apiKey,
  storageGet,
  storageSet,
  storageRemove,
});

let sessionTimer = null;

/** 만료가 가까우면 idToken을 갱신한다. 성공하면 true. */
async function refreshAuth(force = false) {
  return authClient.refresh(force);
}

/** 로그인 세션 유지: 1분마다 토큰 만료를 확인하고, 화면에 돌아올 때도 확인한다. */
function startSessionTicker() {
  if (sessionTimer) return;
  sessionTimer = setInterval(async () => {
    if (state.mode !== 'connected' || !authClient.hasSession() || authClient.tokenFresh()) return;
    const ok = await refreshAuth(true);
    if (!ok && authClient.lastRefreshFail === 'auth') {
      endSession('로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
  }, 60 * 1000);

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    if (state.mode !== 'connected' || !authClient.hasSession() || authClient.tokenFresh()) return;
    const ok = await refreshAuth(true);
    if (!ok && authClient.lastRefreshFail === 'auth') {
      endSession('로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
  });
}

/* ---------- Realtime Database REST ---------- */

class DbError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'DbError';
    this.kind = kind; // 'locked' | 'auth' | 'permission' | 'network' | 'timeout' | 'other'
  }
}

function dbBase() {
  return state.fbUrl;
}

function dbUrl(path) {
  const clean = String(path || '').replace(/^\/+/, '');
  return `${dbBase()}${clean ? `${clean}.json` : '.json'}`;
}

// 응답 헤더 하나를 안전하게 읽는다(ETag 등 CORS로 노출된 헤더용).
function readResponseHeader(res, name) {
  try {
    if (res && res.headers && typeof res.headers.get === 'function') {
      const value = res.headers.get(name);
      return value ? String(value) : '';
    }
  } catch (_err) { /* ignore */ }
  return '';
}

// 로그인한 idToken을 `?auth=`로 붙여 REST 요청을 보낸다(v25).
// 모바일 네트워크가 끊기거나 백그라운드 전환 뒤 fetch가 영원히 대기하지 않도록
// AbortController 타임아웃(읽기 12초, 쓰기/전송 10초) + Promise.race 하드 타임아웃 안전망을 둔다.
// AbortController가 지연돼도 하드 타임아웃(쓰기 10.5초)에 반드시 finally가 실행돼
// '전송 중...' 버튼이 풀리고 에러 토스트가 뜬다.
// 401 응답이 오면 refresh_token으로 한 번 갱신해 같은 요청을 1회 재시도하고,
// 갱신까지 거절되면(auth) 로그인 화면으로 돌아간다.
// 쓰기(POST·PATCH·PUT·DELETE)가 네트워크 순단(network)으로 실패하면 짧게 1회 자동 재시도한 뒤,
// 그래도 실패할 때만 오류 토스트가 뜬다. (타임아웃은 이미 서버에 닿았을 수 있어 중복 저장을 막으려 재시도하지 않는다.)
async function dbFetch(path, options = {}) {
  if (state.mode === 'locked') throw new DbError('locked', '로그인을 먼저 해 주세요.');
  const method = options.method || 'GET';
  const isRead = method === 'GET';
  const maxAttempts = isRead || options.retry === false ? 1 : 2;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await dbFetchAttempt(path, options);
    } catch (err) {
      const canRetry = attempt + 1 < maxAttempts && err && err.kind === 'network';
      if (!canRetry) throw err;
      await new Promise((resolve) => setTimeout(resolve, WRITE_RETRY_DELAY_MS));
    }
  }
  // 여기에는 도달하지 않지만(마지막 시도는 위에서 throw) 방어적으로 둔다.
  return dbFetchAttempt(path, options);
}

async function dbFetchAttempt(path, options = {}) {
  if (state.mode === 'locked') throw new DbError('locked', '로그인을 먼저 해 주세요.');
  if (!authClient.idToken) throw new DbError('auth', '로그인이 필요해요.');
  if (!authClient.tokenFresh()) {
    // 만료가 가까운 토큰은 보내기 전에 미리 갱신한다.
    await refreshAuth(false);
    if (!authClient.idToken) throw new DbError('auth', '로그인이 만료됐어요. 다시 로그인해 주세요.');
  }

  const method = options.method || 'GET';
  const hasBody = options.body !== undefined;
  const isRead = method === 'GET';
  // v26: 조건부 GET(ETag) — X-Firebase-ETag: true로 ETag 응답을 요청하고, 직전 ETag가 있으면
  // If-None-Match로 보내 변경이 없을 때 HTTP 304(본문 0바이트)로 끝낸다.
  // 조건부 요청(options.conditional: true)일 때는 항상 { notModified, etag, data }를 돌려주고,
  // 일반 요청은 v25처럼 JSON(또는 null)을 그대로 돌려준다.
  const conditional = isRead && options.conditional === true;
  const requestHeaders = {};
  if (hasBody) requestHeaders['Content-Type'] = 'application/json';
  if (conditional) {
    requestHeaders['X-Firebase-ETag'] = 'true';
    if (options.etag) requestHeaders['If-None-Match'] = String(options.etag);
  }
  let requestUrl = dbUrl(path);
  if (options.query && typeof options.query === 'object') {
    const params = new URLSearchParams();
    for (const key of Object.keys(options.query)) {
      const value = options.query[key];
      if (value !== undefined && value !== null) params.set(key, String(value));
    }
    const qs = params.toString();
    if (qs) requestUrl += `${requestUrl.includes('?') ? '&' : '?'}${qs}`;
  }
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : (isRead ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
  const timeoutMessage = isRead
    ? 'Firebase 응답이 없어 연결을 멈췄어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
    : 'Firebase로 보내는 데 시간이 너무 오래 걸려 멈췄어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.';

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;

  const abort = () => {
    timedOut = true;
    try { if (controller) controller.abort(); } catch (_err) { /* ignore */ }
  };

  const attempt = (async () => {
    let res;
    let text;
    let authRetried = false;
    const send = () => fetch(authClient.withAuth(requestUrl), {
      method,
      headers: requestHeaders,
      body: hasBody ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
      signal: controller ? controller.signal : undefined,
    });
    try {
      res = await send();

      // 401: idToken이 만료·무효화됨 → refresh_token으로 한 번 갱신 후 같은 요청을 1회 재시도한다.
      if (res.status === 401 && !authRetried) {
        authRetried = true;
        const refreshed = await refreshAuth(true);
        if (refreshed && !timedOut) {
          res = await send();
        } else if (!refreshed && (authClient.lastRefreshFail === 'auth' || authClient.lastRefreshFail === 'config')) {
          endSession('로그인이 만료됐어요. 다시 로그인해 주세요.');
          throw new DbError('auth', '로그인이 만료됐어요. 다시 로그인해 주세요.');
        } else if (!refreshed) {
          throw new DbError('network', '로그인 연장에 실패했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
        }
      }

      // 304 Not Modified: ETag가 같아 데이터가 그대로다 → 본문 0바이트, item.apply()도 건너뛴다.
      if (res.status === 304 && conditional) {
        return {
          notModified: true,
          etag: readResponseHeader(res, 'etag') || (options.etag ? String(options.etag) : ''),
          data: null,
        };
      }

      if (res.status === 401 || res.status === 403) {
        throw new DbError('permission', '권한이 없어요. Firebase 규칙에서 로그인한 계정에 studio 경로 읽기·쓰기를 허용해 주세요.');
      }

      if (!res.ok) {
        const httpErr = new DbError('other', `Firebase 요청이 실패했어요 (${res.status}). 잠시 후 다시 시도해 주세요.`);
        httpErr.status = res.status;
        throw httpErr;
      }

      text = await res.text();
    } catch (err) {
      if (err instanceof DbError) throw err;
      if (timedOut) throw new DbError('timeout', timeoutMessage);
      throw new DbError('network', 'Firebase에 연결하지 못했어요. 인터넷 연결이나 DB 주소를 확인해 주세요.');
    }

    if (conditional) {
      let parsed = null;
      if (text) {
        try { parsed = JSON.parse(text); } catch (_err) { parsed = null; }
      }
      return { notModified: false, etag: readResponseHeader(res, 'etag'), data: parsed };
    }

    if (!text) return null;
    try { return JSON.parse(text); } catch (_err) { return null; }
  })();

  let abortTimer = null;
  let hardTimer = null;
  const hardTimeout = new Promise((_, reject) => {
    hardTimer = setTimeout(() => {
      abort();
      reject(new DbError('timeout', timeoutMessage));
    }, timeoutMs + HARD_TIMEOUT_GRACE_MS);
  });
  if (controller) abortTimer = setTimeout(abort, timeoutMs);

  try {
    return await Promise.race([attempt, hardTimeout]);
  } finally {
    if (abortTimer) clearTimeout(abortTimer);
    if (hardTimer) clearTimeout(hardTimer);
    // 레이스가 먼저 끝난 뒤 attempt가 늦게 실패해도 처리되지 않은 거부로 남지 않게 한다.
    attempt.catch(() => {});
  }
}

/* ---------- REST 폴링 (v26: ETag 조건부 GET + shallow 폴백 + 활성 탭 우선) ---------- */

// v23까지는 messages · ig_calendar · claude_logs에 EventSource(SSE)를 상시 열어 두었다.
// 모바일 크롬은 같은 호스트(firebaseio.com)에 HTTP/1.1 연결을 6개까지만 동시에 열기 때문에,
// 앱 전환·백그라운드 복귀·다중 탭에서는 SSE가 연결을 점유한 채 새 POST(보내기)가 큐에 갇혀
// '전송 중...'에서 멈췄다. v24부터는 상시 연결을 0개로 두고, 화면이 보이는 동안만
// 가벼운 REST GET을 순서대로(동시 1개) 폴링한다.
// v26: 폴링 GET에 Firebase ETag 조건부 요청(X-Firebase-ETag: true + If-None-Match)을 붙여
// 변경이 없으면 HTTP 304(본문 0바이트)로 끝내고 item.apply()(전체 재렌더링)를 건너뛴다.
// ETag 응답 헤더를 읽지 못하는 환경이면 ?shallow=true 키 목록 서명 비교 + 30초마다 1회 전체 조회로 폴백한다.
// 또한 지금 보고 있는 탭의 핵심 데이터만 5초(CORE_POLL_INTERVAL_MS)마다, 나머지는 30초(IDLE_POLL_INTERVAL_MS)마다 확인한다.
const POLL_ITEMS = {
  messages: {
    path: `${DB_ROOT}/messages`,
    core: true,
    apply: (val) => { messages = snapshotToMessages(val); loaded.messages = true; renderChat(); },
  },
  claude: {
    path: `${DB_ROOT}/claude_logs`,
    core: true,
    apply: (val) => { claudeLogs = snapshotToClaudeLogs(val); loaded.claude = true; renderClaudeLogs(); },
  },
  ig: {
    path: `${DB_ROOT}/ig_calendar`,
    core: true,
    apply: (val) => { igCalendar = snapshotToIgCalendar(val); loaded.ig = true; renderInsta(); },
  },
  todos: {
    path: `${DB_ROOT}/todos`,
    core: false,
    apply: (val) => { todos = snapshotToTodos(val); loaded.todos = true; renderTodo(); },
  },
  members: {
    path: `${DB_ROOT}/members`,
    core: false,
    apply: (val) => { memberData = snapshotToMembers(val); loaded.members = true; renderMembers(); },
  },
};

// 탭별 우선 순서 — 초기 조회·탭 전환 최신화 때 그 탭이 보는 데이터를 먼저 읽는다.
const TAB_POLL_ORDER = {
  chat: ['messages', 'members', 'claude', 'ig', 'todos'],
  todo: ['todos', 'members', 'messages', 'claude', 'ig'],
  insta: ['ig', 'members', 'messages', 'claude', 'todos'],
  claude: ['claude', 'members', 'messages', 'ig', 'todos'],
  settings: ['members', 'todos', 'messages', 'claude', 'ig'],
};

// 탭별로 5초(CORE_POLL_INTERVAL_MS)마다 확인하는 핵심 데이터 1종. 나머지 데이터는 30초(IDLE_POLL_INTERVAL_MS)마다 확인한다.
const TAB_CORE_KEY = {
  chat: 'messages',
  todo: 'todos',
  insta: 'ig',
  claude: 'claude',
  settings: 'members',
};

function activeCoreKey() {
  return TAB_CORE_KEY[state.activeTab] || TAB_CORE_KEY.chat;
}

const poll = {
  timer: null,
  busy: false,
  queue: [],          // [{ key, forceFull }]
  gen: -1,
  // ETag 응답 헤더를 읽을 수 있다고 가정하고 시작한다. 200 응답에 ETag가 없거나 ETag 요청이
  // 거절되면 false로 바꾸고 shallow+30초 전체 조회 폴백으로 전환한다.
  etagSupported: true,
  etags: {},          // key -> 직전 ETag (If-None-Match로 보낸다)
  lastAt: {},         // key -> 마지막 폴링 시도 시각(ms)
  sigs: {},           // key -> 마지막 적용 데이터 JSON 서명 (shallow 폴백의 apply 스킵용)
  keySigs: {},        // key -> 마지막 키 목록 서명 (?shallow=true 응답 비교용)
  fullAt: {},         // key -> 마지막 전체 조회 시각(ms, shallow 폴백의 30초 전체 재조회 주기)
};

function stopPolling() {
  if (poll.timer) {
    clearInterval(poll.timer);
    poll.timer = null;
  }
  poll.queue.length = 0;
  poll.gen = -1;
}

/** hidden: 폴링 타이머와 대기열을 완전히 비운다(배터리·소켓 낭비 방지). 복귀 시 resumePolling + handleResume이 즉시 갱신한다. */
function pausePolling() {
  if (poll.timer) {
    clearInterval(poll.timer);
    poll.timer = null;
  }
  poll.queue.length = 0;
}

function startPolling(gen) {
  if (poll.timer) clearInterval(poll.timer);
  poll.gen = gen;
  poll.timer = setInterval(() => pollTick(gen), CORE_POLL_INTERVAL_MS);
}

function resumePolling() {
  if (state.mode !== 'connected') return;
  if (document.visibilityState === 'hidden') return;
  if (poll.timer) return;
  const gen = rt.gen;
  poll.gen = gen;
  poll.timer = setInterval(() => pollTick(gen), CORE_POLL_INTERVAL_MS);
}

function pollKeysForActiveTab() {
  const base = TAB_POLL_ORDER[state.activeTab] || TAB_POLL_ORDER.chat;
  const rest = Object.keys(POLL_ITEMS).filter((key) => !base.includes(key));
  return [...base, ...rest];
}

const POLL_DUE_SLACK_MS = 750; // setInterval 오차(5초가 살짝 일찍 올 때) 보정

/**
 * 5초 폴링 틱: 지금 보고 있는 탭의 핵심 데이터 + 30초가 지난 나머지 데이터만 확인한다.
 *   - 활성 탭 핵심 데이터: CORE_POLL_INTERVAL_MS(5초)마다
 *   - 다른 탭·목록 데이터: IDLE_POLL_INTERVAL_MS(30초)마다
 */
function pollTick(gen) {
  if (state.mode !== 'connected' || gen !== rt.gen) return;
  if (document.visibilityState === 'hidden') return;
  const now = Date.now();
  const coreKey = activeCoreKey();
  const due = [];
  for (const key of pollKeysForActiveTab()) {
    const interval = key === coreKey ? CORE_POLL_INTERVAL_MS : IDLE_POLL_INTERVAL_MS;
    if (now - (poll.lastAt[key] || 0) >= interval - POLL_DUE_SLACK_MS) due.push(key);
  }
  if (due.length) enqueuePoll(due, gen);
}

function enqueuePoll(keys, gen, options = {}) {
  if (state.mode !== 'connected' || gen !== rt.gen) return;
  const forceFull = options.forceFull === true;
  const list = options.front ? keys.slice().reverse() : keys;
  for (const key of list) {
    if (!POLL_ITEMS[key]) continue;
    const existing = poll.queue.find((entry) => entry.key === key);
    if (existing) {
      if (forceFull) existing.forceFull = true;
      continue;
    }
    const entry = { key, forceFull };
    if (options.front) poll.queue.unshift(entry);
    else poll.queue.push(entry);
  }
  pumpPollQueue(gen);
}

async function pumpPollQueue(gen) {
  if (poll.busy) return;
  if (state.mode !== 'connected' || gen !== rt.gen) { poll.queue.length = 0; return; }
  if (document.visibilityState === 'hidden') return;
  poll.busy = true;
  try {
    while (poll.queue.length && state.mode === 'connected' && gen === rt.gen) {
      if (document.visibilityState === 'hidden') break;
      const entry = poll.queue.shift();
      await pollKey(entry.key, gen, { forceFull: entry.forceFull });
    }
  } finally {
    poll.busy = false;
  }
  if (poll.queue.length && state.mode === 'connected' && gen === rt.gen && document.visibilityState !== 'hidden') {
    pumpPollQueue(gen);
  }
}

function keyListSignature(val) {
  if (!val || typeof val !== 'object') return '';
  return Object.keys(val).sort().join('\u0001');
}

function jsonSignature(val) {
  try { return JSON.stringify(val); } catch (_err) { return `unsignable:${Date.now()}`; }
}

/** 데이터를 화면에 반영(item.apply)하고 서명·시각을 기록한다. */
function applyPollData(key, item, data) {
  poll.sigs[key] = jsonSignature(data);
  poll.keySigs[key] = keyListSignature(data);
  poll.fullAt[key] = Date.now();
  item.apply(data);
}

/** REST GET 1회로 해당 목록을 읽어 최신화한다. 성공하면 연결 정상으로 표시한다. */
async function pollKey(key, gen, options = {}) {
  const item = POLL_ITEMS[key];
  if (!item) return false;
  if (state.mode !== 'connected' || gen !== rt.gen) return false;
  poll.lastAt[key] = Date.now(); // 실패해도 같은 틱에서 반복 요청하지 않게 시도 시각을 먼저 남긴다
  const forceFull = options.forceFull === true;
  try {
    if (poll.etagSupported) {
      try {
        await pollKeyEtag(key, item, forceFull);
        if (state.mode !== 'connected' || gen !== rt.gen) return false;
        markPollHealthy();
        return true;
      } catch (err) {
        // ETag 요청 헤더가 CORS/서버에서 거절됐거나 네트워크 오류면 일반 GET으로 한 번 확인한다.
        // 일반 GET은 성공하면 이 환경은 ETag를 못 쓴다고 판단해 shallow 폴백으로 전환한다.
        if (!(err && (err.kind === 'network' || err.kind === 'other'))) throw err;
        const plain = await dbFetch(item.path, { timeoutMs: READ_TIMEOUT_MS });
        if (state.mode !== 'connected' || gen !== rt.gen) return false;
        poll.etagSupported = false;
        applyPollData(key, item, plain);
        markPollHealthy();
        return true;
      }
    }
    await pollKeyShallow(key, item, forceFull);
    if (state.mode !== 'connected' || gen !== rt.gen) return false;
    markPollHealthy();
    return true;
  } catch (err) {
    if (state.mode !== 'connected' || gen !== rt.gen) return false;
    if (err && err.kind === 'locked') return false;
    if (options.silent) return false; // 쓰기 직후 후속 조회 실패는 조용히 넘기고 다음 폴링에 맡긴다
    if (isTransientError(err)) {
      const silent = noteTransientFailure(err);
      if (silent) {
        // 일시 실패 1회: 그 항목만 잠시 뒤 조용히 한 번 더 읽는다.
        setTimeout(() => {
          if (state.mode === 'connected' && gen === rt.gen && document.visibilityState !== 'hidden' && conn.connected) {
            enqueuePoll([key], gen, { front: true });
          }
        }, RESUME_RETRY_DELAY_MS);
      }
      return false;
    }
    // 권한 오류(401·403) 등은 즉시 오류 배너를 띄우고 폴링을 멈춘다.
    stopPolling();
    conn.connected = false;
    conn.permError = (err && err.message) || 'Firebase 연결에 문제가 있어요.';
    recomputeConn();
    return false;
  }
}

/**
 * ETag 조건부 GET.
 * - 304 Not Modified(본문 0바이트): 데이터가 그대로 → item.apply()(전체 재렌더링)를 건너뛴다.
 * - 200: 본문을 반영하고 새 ETag를 저장한다(새 키 추가든 기존 항목 수정이든 즉시 감지).
 * - 200인데 ETag 헤더가 비어 있으면 브라우저가 헤더를 못 읽는 환경 → shallow 폴백으로 전환한다.
 */
async function pollKeyEtag(key, item, forceFull) {
  const prevEtag = forceFull ? '' : (poll.etags[key] || '');
  const res = await dbFetch(item.path, { timeoutMs: READ_TIMEOUT_MS, conditional: true, etag: prevEtag });
  const notModified = !!(res && res.notModified === true);
  const etag = res && typeof res.etag === 'string' ? res.etag : '';
  if (notModified) {
    if (etag) poll.etags[key] = etag;
    poll.fullAt[key] = Date.now();
    return;
  }
  const data = res ? res.data : null;
  if (!etag) {
    poll.etagSupported = false;
    applyPollData(key, item, data);
    return;
  }
  poll.etags[key] = etag;
  applyPollData(key, item, data);
}

/**
 * ETag를 못 쓸 때의 폴백(shallow + 30초 전체 조회).
 * 1) 평소에는 ?shallow=true로 키 목록만 받아(60~84배 작음) 직전 키 목록 서명과 비교한다.
 *    키 목록이 그대로면 아무것도 하지 않는다(apply 생략).
 * 2) 키가 추가·삭제됐으면 곧바로 전체 조회해 반영한다.
 * 3) 키 변화가 없어도 SHALLOW_FULL_REFRESH_MS(30초)마다 1회 전체 조회해 기존 항목 내용 수정을 반영한다.
 *    전체 조회 결과의 JSON 서명이 직전과 같으면 item.apply()(DOM 재렌더링)를 건너뛴다.
 */
async function pollKeyShallow(key, item, forceFull) {
  const now = Date.now();
  const hasSig = Object.prototype.hasOwnProperty.call(poll.sigs, key);
  const fullDue = forceFull || !hasSig || !poll.fullAt[key] || (now - poll.fullAt[key] >= SHALLOW_FULL_REFRESH_MS);
  if (!fullDue) {
    const keysMap = await dbFetch(item.path, { timeoutMs: READ_TIMEOUT_MS, query: { shallow: 'true' } });
    if (state.mode !== 'connected') return;
    if (keyListSignature(keysMap) === poll.keySigs[key]) return; // 키 변화 없음 → 30초 전체 조회 전까지 스킵
  }
  const data = await dbFetch(item.path, { timeoutMs: READ_TIMEOUT_MS });
  if (state.mode !== 'connected') return;
  const sig = jsonSignature(data);
  const keysSig = keyListSignature(data);
  const changed = forceFull || !hasSig || sig !== poll.sigs[key] || keysSig !== poll.keySigs[key];
  poll.fullAt[key] = Date.now();
  if (!changed) return; // 전체 조회는 했지만 직전 JSON 서명과 같음 → item.apply() 생략
  applyPollData(key, item, data);
}

function markPollHealthy() {
  const wasHealthy = conn.connected && state.conn === 'connected';
  conn.connected = true;
  conn.everConnected = true;
  conn.permError = ''; // 정상 응답이 오면 오류 배너·팀원 카드 '연결 오류'를 즉시 해제한다
  conn.timedOut = false;
  transientFailStreak = 0;
  if (conn.timer) {
    clearTimeout(conn.timer);
    conn.timer = null;
  }
  if (!wasHealthy) recomputeConn();
}

/** 쓰기 성공·탭 전환 직후 해당 목록을 즉시 1회 전체 조회한다(forceFull: ETag 조건 없이 본문을 받아 바로 반영). */
function refreshNow(key, options = {}) {
  if (state.mode !== 'connected' || !POLL_ITEMS[key]) return Promise.resolve(false);
  const gen = rt.gen;
  if (options.await) return pollKey(key, gen, { silent: options.silent === true, forceFull: true });
  enqueuePoll([key], gen, { front: true, forceFull: true });
  return Promise.resolve(true);
}

/** 화면 복귀 시 모든 목록을 순차로 즉시 한 번씩 강제 전체 조회한다. */
function refreshAllNow() {
  if (state.mode !== 'connected') return;
  enqueuePoll(pollKeysForActiveTab(), rt.gen, { front: true, forceFull: true });
}

/** 탭 전환 직후: 지금 보고 있는 탭의 핵심 데이터(+항상 보이는 팀원 상태)를 즉시 강제 전체 조회한다. */
function refreshActiveTabNow() {
  if (state.mode !== 'connected') return;
  const keys = [activeCoreKey()];
  if (!keys.includes('members')) keys.push('members');
  enqueuePoll(keys, rt.gen, { front: true, forceFull: true });
}

function closeStreams() {
  // v24: SSE 스트림은 없다. 열려 있던 폴링 타이머·대기열만 정리한다.
  stopPolling();
}

let reconnectTimer = null;
let transientFailStreak = 0; // 연속된 일시 끊김 횟수 — 오류 배너를 띄우기 전에 조용히 재시도하는 데 쓴다

function isTransientError(err) {
  return !err || err.kind === 'network' || err.kind === 'timeout';
}

function scheduleReconnect(delay = RECONNECT_DELAY_MS) {
  if (reconnectTimer || state.mode !== 'connected') return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (state.mode === 'connected') connectRealtime({ fromRetry: true });
  }, delay);
}

/** visibilitychange·focus·online 때 connectRealtime()을 다시 시도해야 하는 상태인지 본다. (v24: 폴링이라 끊긴 스트림은 없다) */
function shouldAutoReconnect() {
  if (state.mode !== 'connected') return false;
  if (state.conn === 'error') return true;
  if (state.conn === 'reconnecting') return true;
  return false;
}

/**
 * 일시적인 네트워크 끊김(백그라운드 복귀·네트워크 전환)을 처리한다.
 * 이미 연결된 상태에서의 첫 일시 실패 1회는 배지·배너를 건드리지 않고 다음 폴링에서 조용히 다시 시도한다.
 * 계속 실패할 때에만 오류를 보여 준다.
 * @returns {boolean} 배지·배너 없이 조용히 넘긴 첫 실패면 true
 */
function noteTransientFailure(err) {
  transientFailStreak += 1;
  if (conn.connected && conn.everConnected && transientFailStreak === 1) {
    return true;
  }
  conn.connected = false;
  if (transientFailStreak <= (conn.everConnected ? 2 : 1)) {
    conn.permError = '';
    conn.timedOut = false;
    recomputeConn(); // 이미 연결된 적이 있으면 '재연결 중…' (배너 숨김)
    scheduleReconnect(transientFailStreak === 1 ? RESUME_RETRY_DELAY_MS : RECONNECT_DELAY_MS);
    return false;
  }
  conn.timedOut = true;
  conn.permError = (err && err.message) || 'Firebase에 연결하지 못했어요. 주소와 인터넷 연결, Firebase 규칙을 확인해 주세요.';
  recomputeConn();
  scheduleReconnect(RECONNECT_DELAY_MS);
  return false;
}

/** 🔄 다시 연결 버튼: 즉시 새로 조회한다. */
function retryConnect() {
  if (state.mode !== 'connected') return;
  connectRealtime({ resume: true });
  toast('Firebase에 다시 연결하고 있어요…');
}

function armConnectTimeout(gen) {
  conn.timer = setTimeout(() => {
    if (gen !== rt.gen) return;
    if (!conn.everConnected && !conn.connected) {
      conn.timedOut = true;
      recomputeConn();
    }
  }, CONNECT_TIMEOUT_MS);
}

async function connectRealtime(options = {}) {
  const resume = options.resume === true;
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  const gen = ++rt.gen;
  closeStreams();
  const keepEverConnected = conn.everConnected;
  const prevPermError = conn.permError;
  resetConn();
  conn.everConnected = keepEverConnected; // 한 번 연결된 적이 있으면 '재연결 중…' 상태를 유지한다
  // 백그라운드 복귀·네트워크 전환(resume)이면 기존 오류 배너를 내리고 조용히 다시 조회한다.
  // 자동 재시도(fromRetry) 중에는 이미 떠 있는 오류 배너를 깜박이지 않게 그대로 둔다(성공 시 markPollHealthy가 해제).
  conn.permError = resume ? '' : prevPermError;
  if (resume) transientFailStreak = 0;
  recomputeConn();
  armConnectTimeout(gen);

  // hidden 상태에서는 폴링하지 않는다 — 화면이 보일 때 visible 처리(handleResume)가 다시 시작한다.
  if (document.visibilityState === 'hidden') {
    if (conn.timer) { clearTimeout(conn.timer); conn.timer = null; }
    return;
  }

  // 초기 1회: 지금 보고 있는 탭의 데이터부터 순서대로(동시 1개) 읽는다.
  for (const key of pollKeysForActiveTab()) {
    if (state.mode !== 'connected' || gen !== rt.gen) return;
    await pollKey(key, gen, { forceFull: true }); // 초기 조회·복귀는 ETag 조건 없이 전체를 받아 바로 반영한다
    if (!conn.connected) return; // 첫 조회부터 실패 — noteTransientFailure가 오류 상태·재연결을 맡는다
  }
  if (state.mode === 'connected' && gen === rt.gen) startPolling(gen);
}

let lastResumeAt = 0;
let hiddenAt = 0;
/**
 * 모바일 앱 전환 후 복귀(visible·focus·online) 처리.
 * 기존 오류 상태이거나 한동안 백그라운드에 있었으면 오류 배너를 띄우기 전에 조용히 다시 조회(connectRealtime)하고,
 * 평상시 복귀이면 폴링 타이머를 되살리고 모든 목록을 즉시 1회 갱신한다.
 */
function handleResume(force = false) {
  if (state.mode !== 'connected') return;
  if (document.visibilityState === 'hidden') return;
  const now = Date.now();
  if (!force && now - lastResumeAt < 800) return; // visible와 focus가 겹쳐 불려도 한 번만
  lastResumeAt = now;
  const longHidden = hiddenAt > 0 && now - hiddenAt >= 15000;
  hiddenAt = 0;
  if (force || longHidden || shouldAutoReconnect()) {
    connectRealtime({ resume: true });
    return;
  }
  resumePolling();
  refreshAllNow();
}

/* ---------- 모드 전환 ---------- */

function updateClaudeKeyUi() {
  const saved = !!storageGet(STORAGE_KEY_CLAUDE);
  const badge = $('#claudeKeyBadge');
  if (badge) setBadge(badge, saved ? '저장됨' : '저장 안 됨', saved ? 'ok' : '');
  const input = $('#claudeKeyInput');
  if (input) {
    input.placeholder = saved ? '저장된 키가 있어요 · 바꾸려면 새 키 입력' : 'sk-ant-... (선택)';
  }
  const delBtn = $('#claudeKeyDeleteBtn');
  if (delBtn) delBtn.hidden = !saved;
  const msg = $('#claudeKeyMsg');
  if (msg && !msg.classList.contains('is-error')) {
    msg.textContent = saved
      ? '이 브라우저(localStorage)에만 저장되어 있어요. 입력칸에는 다시 표시하지 않아요.'
      : '아직 저장된 키가 없어요. 선택 사항이라 지금은 비워 둬도 괜찮아요.';
    msg.className = 'field-msg field-msg--muted';
  }
}

function updateApiKeyUi() {
  const saved = !!state.apiKey;
  const input = $('#fbKeyInput');
  if (input) {
    input.placeholder = saved ? '저장된 키가 있어요 · 바꾸려면 새 키 입력' : 'AIza... (로그인에 필요)';
  }
  const msg = $('#fbKeyMsg');
  if (msg && !msg.classList.contains('is-error')) {
    msg.textContent = saved
      ? '이 브라우저(localStorage)에만 저장되어 있어요. 입력칸에는 다시 표시하지 않아요.'
      : 'Firebase 콘솔 → 프로젝트 설정 → 일반 → 웹 API 키 값을 붙여넣어 주세요.';
    msg.className = 'field-msg field-msg--muted';
  }
}

function updateLockUi() {
  const signedIn = !!authClient.idToken;
  const locked = state.mode === 'locked';

  const lockBtn = $('#lockBtn');
  if (lockBtn) lockBtn.hidden = !signedIn;
  const lockNowBtn = $('#lockNowBtn');
  if (lockNowBtn) lockNowBtn.disabled = !signedIn;

  const badge = $('#lockBadge');
  if (badge) {
    if (signedIn) setBadge(badge, '로그인됨', 'ok');
    else if (locked) setBadge(badge, '잠김', 'warn');
    else setBadge(badge, '로그아웃됨', '');
  }

  const row = $('#lockStatusRow');
  const text = $('#lockStatus');
  if (row && text) {
    let message = '';
    let tone = '';
    if (signedIn) {
      message = '로그인되어 있어요. 이 브라우저에서 로그아웃하면 즉시 잠겨요.';
      tone = ' is-ok';
    } else if (locked) {
      message = '잠겨 있어요. 이메일과 비밀번호로 로그인하면 채팅과 할일이 열려요.';
      tone = ' is-wait';
    } else if (state.fbUrl && state.apiKey) {
      message = '로그인하면 스튜디오가 열려요.';
      tone = ' is-wait';
    } else {
      message = 'Firebase DB 주소와 Web API Key를 저장하면 로그인 잠금이 켜져요.';
    }
    row.className = `conn-status${tone}`;
    text.textContent = message;
  }
  updateApiKeyUi();
}

function updateModeUi() {
  const connected = state.mode === 'connected';

  const demoBanner = $('#demoBanner');
  if (demoBanner) demoBanner.hidden = connected;

  for (const id of ['chatSender', 'chatInput', 'chatSend']) {
    const node = document.getElementById(id);
    if (node) node.disabled = !connected;
  }
  const chatInput = $('#chatInput');
  if (chatInput) chatInput.placeholder = connected ? '메시지를 입력하세요' : 'Firebase 연동 후 메시지를 보낼 수 있어요';
  const chatHint = $('#chatHint');
  if (chatHint) chatHint.hidden = connected;
  const archiveBar = $('#chatArchiveBar');
  if (archiveBar) archiveBar.hidden = !connected;

  for (const id of ['todoTitle', 'todoDetail', 'todoAssignee', 'todoCategory', 'todoAddBtn']) {
    const node = document.getElementById(id);
    if (node) node.disabled = !connected;
  }
  const todoHint = $('#todoHint');
  if (todoHint) todoHint.hidden = connected;

  const igHint = $('#igHint');
  if (igHint) igHint.hidden = connected;
  for (const id of ['igCommentText', 'igCommentSend']) {
    const node = document.getElementById(id);
    if (node) node.disabled = !connected;
  }

  for (const id of ['claudeInput', 'claudeSend']) {
    const node = document.getElementById(id);
    if (node) node.disabled = !connected;
  }
  const claudeHint = $('#claudeHint');
  if (claudeHint) claudeHint.hidden = connected;

  const disconnectBtn = $('#fbDisconnectBtn');
  if (disconnectBtn) disconnectBtn.hidden = !(connected && state.fbUrl);

  updateClaudeKeyUi();
  updateLockUi();
}

function renderAll() {
  renderMembers();
  renderChat();
  renderTodo();
  renderInsta();
  renderClaudeLogs();
}

function setLockedChrome(locked) {
  const shell = $('#appShell');
  if (shell) shell.hidden = locked;
  const lock = $('#lockScreen');
  if (lock) lock.hidden = !locked;
}

function showLockScreen(message = '') {
  state.mode = 'locked';
  rt.gen += 1;
  closeStreams();
  resetConn();
  resetArchiveState();

  messages = [];
  claudeLogs = [];
  todos = [];
  memberData = {};
  igCalendar = [];
  loaded = { messages: false, todos: false, members: false, ig: false, claude: false };
  state.igSelectedId = null;
  state.igDay = null;
  state.igFilterMode = 'day';
  state.igEditing = false;
  state.igConflict = null;
  state.igAdding = false;
  state.igShowMonthList = false;
  igEditCtx = null;
  statPanelKind = null;

  setLockedChrome(true);

  const msg = $('#loginMsg');
  if (msg) {
    msg.textContent = message;
    msg.className = message ? 'field-msg is-error' : 'field-msg';
  }
  const emailInput = $('#loginEmail');
  if (emailInput) {
    // 마지막으로 로그인한 이메일은 이 브라우저의 localStorage에만 기억해 미리 채운다(코드에 하드코딩하지 않음).
    emailInput.value = storageGet(STORAGE_KEY_LOGIN_EMAIL) || '';
  }
  const pwInput = $('#loginPassword');
  if (pwInput) { pwInput.value = ''; pwInput.type = 'password'; }
  const toggle = $('#loginPwToggle');
  if (toggle) {
    toggle.textContent = '보기';
    toggle.setAttribute('aria-pressed', 'false');
  }
  const loginBtn = $('#loginBtn');
  if (loginBtn) {
    loginBtn.disabled = false;
    loginBtn.textContent = '로그인';
  }

  const pill = $('#connPill');
  if (pill) {
    pill.className = 'pill pill--locked';
    const label = $('#connPillText');
    if (label) label.textContent = '잠김';
  }
  const fbBadge = $('#fbBadge');
  if (fbBadge) setBadge(fbBadge, '잠김', 'warn');
  const fbStatus = $('#fbStatus');
  if (fbStatus) fbStatus.textContent = '로그인하면 Firebase에 연결돼요.';
  const fbRow = $('#fbStatusRow');
  if (fbRow) fbRow.className = 'conn-status is-wait';

  updateModeUi();
  renderAll();

  requestAnimationFrame(() => {
    if (state.mode !== 'locked') return;
    if (emailInput && !emailInput.value) emailInput.focus();
    else if (pwInput) pwInput.focus();
  });
}

/** 로그인한 세션으로 스튜디오를 연다. DB 주소와 Web API Key가 모두 있을 때만 연결한다. */
function beginSession() {
  if (!state.fbUrl || !state.apiKey) {
    enterStudio();
    return;
  }
  const wasLocked = state.mode === 'locked';
  state.mode = 'connected';
  setLockedChrome(false);
  if (wasLocked) {
    messages = [];
    claudeLogs = [];
    todos = [];
    memberData = {};
    igCalendar = [];
    loaded = { messages: false, todos: false, members: false, ig: false, claude: false };
    resetArchiveState();
  }
  if (state.activeTab === 'locked') state.activeTab = 'chat';
  updateModeUi();
  renderAll();
  connectRealtime();
  startSessionTicker();
}

/** 로그아웃: localStorage의 로그인 토큰을 지우고 즉시 로그인 화면으로 돌아간다. */
function endSession(message) {
  authClient.clear();
  showLockScreen(message);
}

/** 설정 상태에 맞는 화면을 연다: DB URL+Web API Key가 있으면 로그인 확인 후 연결, 없으면 데모/설정 모드. */
function enterStudio() {
  if (state.fbUrl && state.apiKey) {
    if (!authClient.hasSession()) {
      showLockScreen('');
      return;
    }
    beginSession();
    return;
  }
  if (state.fbUrl || state.apiKey) {
    enterSetupMode(state.apiKey ? 'db' : 'key');
    return;
  }
  enterDemoMode();
}

function enterDemoMode() {
  state.mode = 'demo';
  rt.gen += 1;
  closeStreams();
  resetConn();
  resetArchiveState();
  setLockedChrome(false);

  const demo = buildDemoData();
  messages = demo.messages;
  claudeLogs = snapshotToClaudeLogs(demo.claudeLogs || []);
  todos = demo.todos;
  igCalendar = snapshotToIgCalendar(Object.fromEntries((demo.igCalendar || []).map((it) => [it.id, it])));
  memberData = {};
  loaded = { messages: true, todos: true, members: true, ig: true, claude: true };
  updateModeUi();
  renderAll();
  applyConn('demo');
}

/** 설정이 일부만 저장됐을 때: 데모 모드로 열고 연동 설정 탭에서 안내한다. */
function enterSetupMode(missing) {
  enterDemoMode();
  const target = missing === 'key' ? $('#fbKeyMsg') : $('#fbUrlMsg');
  if (target) {
    target.textContent = missing === 'key'
      ? 'Firebase Web API Key를 함께 저장하면 로그인 잠금이 켜져요.'
      : 'Firebase DB 주소를 함께 저장하면 로그인 잠금이 켜져요.';
    target.className = 'field-msg is-error';
  }
  setActiveTab('settings');
  toast('Firebase 설정이 일부만 저장되어 있어요. DB 주소와 Web API Key를 함께 저장해 주세요.');
}

/** 헤더·설정의 로그아웃 버튼: 저장된 로그인 토큰을 지우고 즉시 로그인 화면으로 돌아간다. */
function doLogout() {
  if (!authClient.hasSession()) return;
  if (!confirm('로그아웃하면 이 브라우저에서 채팅과 할일이 잠겨요. 계속할까요?')) return;
  authClient.clear();
  showLockScreen('로그아웃했어요. 다시 보려면 로그인해 주세요.');
  toast('로그아웃했어요. 스튜디오를 잠갔습니다.');
}

/* ---------- 입력 검증 ---------- */

function normalizeDbUrl(input) {
  let value = String(input || '').trim();
  if (!value) return { ok: false, error: 'Firebase DB 주소를 입력해 주세요.' };
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) value = `https://${value}`;
  let url;
  try {
    url = new URL(value);
  } catch (_err) {
    return { ok: false, error: '주소 형식이 올바르지 않아요. 예: https://내-프로젝트-default-rtdb.firebaseio.com/' };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, error: 'https:// 로 시작하는 주소를 입력해 주세요.' };
  }
  const host = url.hostname.toLowerCase();
  if (!(host.endsWith('.firebaseio.com') || host.endsWith('.firebasedatabase.app'))) {
    return { ok: false, error: 'Firebase Realtime Database 주소(*.firebaseio.com 또는 *.firebasedatabase.app)를 입력해 주세요.' };
  }
  return { ok: true, url: `${url.origin}/` };
}

function normalizeApiKey(input) {
  const value = String(input || '').trim();
  if (!value) return { ok: false, error: 'Firebase Web API Key를 입력해 주세요.' };
  if (/\s/.test(value)) return { ok: false, error: 'Web API Key에는 공백이 들어가면 안 돼요.' };
  if (value.length < 20 || value.length > 200 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    return { ok: false, error: 'Web API Key 형식이 올바르지 않아요. Firebase 콘솔 → 프로젝트 설정 → 일반 → 웹 API 키 값을 확인해 주세요.' };
  }
  return { ok: true, value };
}

/* ---------- 탭 ---------- */

const TAB_NAMES = ['chat', 'todo', 'insta', 'claude', 'settings'];

function setActiveTab(name, options = {}) {
  const { focus = false, updateHash = true } = options;
  const tabName = TAB_NAMES.includes(name) ? name : 'chat';
  const changed = state.activeTab !== tabName;
  state.activeTab = tabName;

  for (const btn of $$('.tab')) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  }
  for (const tab of TAB_NAMES) {
    const panel = document.getElementById(`panel-${tab}`);
    if (panel) panel.hidden = tab !== tabName;
  }
  if (updateHash) {
    try { history.replaceState(null, '', `#${tabName}`); } catch (_err) { /* ignore */ }
  }
  if (tabName === 'chat') {
    requestAnimationFrame(scrollChatToBottom);
  }
  if (tabName === 'insta') {
    renderInsta();
  }
  if (tabName === 'claude') {
    renderClaudeLogs();
    requestAnimationFrame(scrollClaudeToBottom);
  }
  if (focus) {
    const activeBtn = $(`.tab[data-tab="${tabName}"]`);
    if (activeBtn) activeBtn.focus();
  }
  // 탭을 옮기면 그 탭이 보는 데이터를 즉시 1회 최신화한다(v24: SSE 없이 REST 폴링).
  if (changed && state.mode === 'connected') refreshActiveTabNow();
}

function initialTabFromHash() {
  const raw = (location.hash || '').replace(/^#/, '');
  return TAB_NAMES.includes(raw) ? raw : 'chat';
}

/**
 * 상단 `오늘의 현황` 칩:
 * - 진행 중 / 완료 → 바로 아래에 남은 일·오늘 한 일 내역을 펼친다(다시 누르면 접힌다).
 * - 내역 항목 → 할일 보드 탭에서 그 카드가 펼쳐진 채로 보이게 한다.
 * - 대화 → 사내 채팅방 탭.
 */
let statPanelKind = null; // null | 'doing' | 'done'

function firstLineOf(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) || '';
}

function statPanelTodos(kind) {
  return todos
    .filter((todo) => todo.status === kind)
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function renderStatPanel() {
  const panel = $('#statPanel');
  if (!panel) return;

  const open = statPanelKind === 'doing' || statPanelKind === 'done';
  panel.hidden = !open;

  for (const btn of $$('[data-stat-jump]')) {
    const kind = btn.dataset.statJump;
    if (kind === 'chat') continue;
    const expanded = open && kind === statPanelKind;
    btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    btn.classList.toggle('is-open', expanded);
  }

  if (!open) return;

  const kind = statPanelKind;
  const items = statPanelTodos(kind);
  const isDone = kind === 'done';

  const title = $('#statPanelTitle');
  if (title) title.textContent = isDone ? '오늘 한 일' : '남은 일';
  const count = $('#statPanelCount');
  if (count) count.textContent = `${items.length}건`;

  const list = $('#statPanelList');
  const empty = $('#statPanelEmpty');
  const frag = document.createDocumentFragment();

  for (const todo of items) {
    const category = CATEGORIES[todo.category] || CATEGORIES.life;
    const person = senderInfo(todo.assignee);

    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'stat-item';
    btn.dataset.todoJump = todo.id;
    btn.setAttribute('aria-label', `${todo.title} - 할일 보드에서 상세히 보기`);

    const top = document.createElement('span');
    top.className = 'stat-item__top';

    const badge = document.createElement('span');
    badge.className = `todo__badge todo__badge--${category.id}`;
    badge.textContent = `${category.emoji} ${category.name}`;

    const who = document.createElement('span');
    who.className = 'stat-item__who';
    const dot = document.createElement('span');
    dot.className = 'stat-item__dot';
    dot.style.background = person.dot;
    who.append(dot, document.createTextNode(person.name));
    top.append(badge, who);

    const name = document.createElement('span');
    name.className = 'stat-item__title';
    name.textContent = todo.title;

    const summary = document.createElement('span');
    summary.className = 'stat-item__summary';
    const sub = typeof todo.subtitle === 'string' ? todo.subtitle.trim() : '';
    const line = sub || firstLineOf(todo.detail);
    if (line) {
      summary.textContent = line;
    } else {
      summary.textContent = isDone ? '메모 없이 완료 처리된 항목이에요' : '세부 메모는 아직 없어요';
      summary.classList.add('is-muted');
    }

    const chev = document.createElement('span');
    chev.className = 'stat-item__chev';
    chev.setAttribute('aria-hidden', 'true');
    chev.textContent = '›';

    btn.append(top, name, summary, chev);
    li.appendChild(btn);
    frag.appendChild(li);
  }

  if (list) list.replaceChildren(frag);
  if (empty) {
    empty.hidden = items.length > 0;
    empty.textContent = isDone ? '오늘 마친 일이 아직 없어요.' : '지금 진행 중인 일이 없어요.';
  }
}

function setStatPanel(kind) {
  const next = kind === 'doing' || kind === 'done' ? kind : null;
  const changed = next !== statPanelKind;
  statPanelKind = next;
  renderStatPanel();
  if (changed && next) {
    const panel = $('#statPanel');
    if (panel) requestAnimationFrame(() => panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }
}

function jumpToStat(rawKind) {
  const kind = rawKind === 'doing' || rawKind === 'done' ? rawKind : 'chat';

  if (kind === 'chat') {
    setStatPanel(null);
    setActiveTab('chat');
    toast('사내 채팅방으로 왔어요.');
    return;
  }

  setStatPanel(statPanelKind === kind ? null : kind);
}

/** 내역 패널의 항목 → 할일 보드 탭에서 해당 카드를 펼친 상태로 보여 준다. */
function openTodoFromPanel(id) {
  const todo = todos.find((t) => t.id === id);
  if (!todo) return;

  // 지금 고른 카테고리 필터에 가려지면 보이지 않으니 전체로 풀어 준다.
  if (state.todoFilter !== FILTER_ALL && todo.category !== state.todoFilter) state.todoFilter = FILTER_ALL;

  expandedTodoIds.add(todo.id);
  setStatPanel(null);
  setActiveTab('todo');
  renderTodo();

  const card = $$('.todo').find((el) => el.dataset.todoId === todo.id) || null;
  const target = card || document.querySelector(`.column[data-status="${todo.status}"]`);
  if (!target) return;

  requestAnimationFrame(() => {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.classList.add('is-flash');
    window.setTimeout(() => target.classList.remove('is-flash'), 1600);
  });

  if (!card) toast('이 항목은 세부 내역이 없어서 보드에서 위치만 보여 드렸어요.');
}

/* ---------- 📅 인스타 달력 렌더 ---------- */

const IG_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
let igPendingSave = null;

function igPad2(n) { return String(n).padStart(2, '0'); }
function igMonthKeyOf(date) { return `${date.getFullYear()}-${igPad2(date.getMonth() + 1)}`; }
function igTodayKey() { const d = new Date(); return `${d.getFullYear()}-${igPad2(d.getMonth() + 1)}-${igPad2(d.getDate())}`; }
function igCurrentMonth() { return state.instaMonth || igMonthKeyOf(new Date()); }

function igParseDateKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function igDateLabel(key) {
  const d = igParseDateKey(key);
  if (!d) return key || '';
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${IG_WEEKDAYS[d.getDay()]})`;
}

function igFormatDateTime(ts) {
  const d = new Date(ts || 0);
  if (!ts || Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${igPad2(d.getHours())}:${igPad2(d.getMinutes())}`;
}

function igItemById(id) {
  return igCalendar.find((it) => it.id === id) || null;
}

function igIsKellyWaiting(item) { return item.status === 'review' || item.status === 'ready'; }

/** 상태 필터: all | kelly(검수중·업로드대기 = Kelly 확인 대기) | plan | producing | review | ready | published */
function igMatchesStatus(item, statusFilter = state.instaStatus) {
  if (!statusFilter || statusFilter === FILTER_ALL) return true;
  if (statusFilter === 'kelly') return igIsKellyWaiting(item);
  return item.status === statusFilter;
}

/** 오늘보다 과거인데 아직 발행완료가 아닌 일정 — '⚠️ 지난 일정 미완료' */
function igIsPastIncomplete(item, todayKey = igTodayKey()) {
  return !!item.date && item.date < todayKey && item.status !== 'published';
}

function igItemsInMonth(monthKey, axis = FILTER_ALL, statusFilter = state.instaStatus) {
  return igCalendar.filter((it) => it.date.startsWith(`${monthKey}-`) && (axis === FILTER_ALL || it.axis === axis) && igMatchesStatus(it, statusFilter));
}

function igVisibleItemsForDay(dateKey) {
  return igCalendar.filter((it) => it.date === dateKey && (state.instaAxis === FILTER_ALL || it.axis === state.instaAxis) && igMatchesStatus(it, state.instaStatus));
}

/* ---------- 필터 결과 보기 (v18) ---------- */

function igHasActiveFilter() {
  return state.instaAxis !== FILTER_ALL || state.instaStatus !== FILTER_ALL;
}

function igFilterLabel() {
  const parts = [];
  if (state.instaAxis !== FILTER_ALL && IG_AXES[state.instaAxis]) parts.push(`${IG_AXES[state.instaAxis].mark} ${IG_AXES[state.instaAxis].name}`);
  if (state.instaStatus !== FILTER_ALL) {
    const def = IG_STATUS_FILTERS.find((d) => d.id === state.instaStatus);
    parts.push(def ? def.label : state.instaStatus);
  }
  return parts.join(' · ');
}

function igSortByDate(items) {
  return items.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.time || '').localeCompare(String(b.time || '')) || String(a.id).localeCompare(String(b.id)));
}

/** 지금 고른 축·상태 필터에 맞는 모든 일정 (날짜순) */
function igFilteredMatches() {
  return igSortByDate(igCalendar.filter((it) => (state.instaAxis === FILTER_ALL || it.axis === state.instaAxis) && igMatchesStatus(it, state.instaStatus)));
}

/** 지금 고른 필터에 맞는 그 달의 일정 (날짜·시간순) */
function igFilteredItemsInMonth(monthKey) {
  return igSortByDate(igItemsInMonth(monthKey, state.instaAxis));
}

/** 필터에 맞는 일정이 있는 달 목록 [{ month, count }] */
function igFilteredMonths() {
  const counts = {};
  for (const it of igFilteredMatches()) {
    const key = it.date.slice(0, 7);
    counts[key] = (counts[key] || 0) + 1;
  }
  return Object.keys(counts).sort().map((month) => ({ month, count: counts[month] }));
}

/**
 * 필터 칩을 눌렀을 때의 화면 전환.
 * - 전체+전체가 아닌 필터가 켜지면 'filtered' 모드: 필터에 맞는 날짜별 일정 전체를 모아 보여 준다.
 * - 지금 고른 날짜(state.igDay)에 맞는 일정이 없으면 이번 달(없으면 전체)의 첫 번째 맞는 날짜로 옮긴다.
 */
function applyIgFilterChange() {
  state.igSelectedId = null;
  state.igAdding = false;
  state.igShowMonthList = false;
  igResetDetailState();

  if (!igHasActiveFilter()) {
    state.igFilterMode = 'day';
    renderInsta();
    return;
  }

  state.igFilterMode = 'filtered';
  const monthKey = igCurrentMonth();
  const dayHasMatch = !!state.igDay && state.igDay.startsWith(`${monthKey}-`) && igVisibleItemsForDay(state.igDay).length > 0;
  if (!dayHasMatch) {
    let target = igFilteredItemsInMonth(monthKey)[0] || null;
    if (!target) {
      // 이번 달에는 없으면 전체에서 첫 번째 맞는 날짜 — 그 달로 함께 이동한다.
      target = igFilteredMatches()[0] || null;
      if (target) state.instaMonth = target.date.slice(0, 7);
    }
    if (target) state.igDay = target.date;
  }
  renderInsta();
}

/** '필터에 맞는 날짜 전체 보기'로 되돌린다 (날짜를 직접 클릭해 하루만 보던 상태에서). */
function showIgFilteredView() {
  if (!igHasActiveFilter()) { renderInsta(); return; }
  state.igSelectedId = null;
  state.igAdding = false;
  state.igShowMonthList = false;
  igResetDetailState();
  state.igFilterMode = 'filtered';
  const monthKey = igCurrentMonth();
  const dayHasMatch = !!state.igDay && state.igDay.startsWith(`${monthKey}-`) && igVisibleItemsForDay(state.igDay).length > 0;
  if (!dayHasMatch) {
    let target = igFilteredItemsInMonth(monthKey)[0] || null;
    if (!target) {
      target = igFilteredMatches()[0] || null;
      if (target) state.instaMonth = target.date.slice(0, 7);
    }
    if (target) state.igDay = target.date;
  }
  renderInsta();
}

/** 필터 결과 화면에서 다른 달로 바로 이동 */
function jumpIgFilteredMonth(monthKey) {
  if (!/^\d{4}-\d{2}$/.test(String(monthKey || ''))) return;
  state.instaMonth = monthKey;
  state.igSelectedId = null;
  state.igAdding = false;
  state.igShowMonthList = false;
  igResetDetailState();
  const items = igFilteredItemsInMonth(monthKey);
  state.igDay = items.length ? items[0].date : igDefaultDayForMonth(monthKey);
  state.igFilterMode = igHasActiveFilter() ? 'filtered' : 'day';
  renderInsta();
  scrollIgDetailIntoView();
}

/** 달을 바꿀 때 기본으로 선택할 날: 이번 달이면 오늘, 다른 달이면 첫 일정이 있는 날(없으면 1일). */
function igDefaultDayForMonth(monthKey) {
  if (monthKey === igMonthKeyOf(new Date())) return igTodayKey();
  const first = igItemsInMonth(monthKey, FILTER_ALL, FILTER_ALL)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.time || '').localeCompare(String(b.time || '')))[0];
  return first ? first.date : `${monthKey}-01`;
}

function igFullDateLabel(dateKey) {
  return `${dateKey.slice(0, 4)}년 ${igDateLabel(dateKey)}`;
}

function igResetDetailState() {
  state.igEditing = false;
  state.igConflict = null;
  igEditCtx = null;
  igPendingSave = null;
}

function newIgId(dateKey) {
  const compact = String(dateKey || '').replace(/-/g, '') || 'ig';
  const rand = Math.random().toString(36).slice(2, 5);
  return `${compact}-new-${Date.now().toString(36)}${rand}`;
}

function igShortText(text, max = 24) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(1, max - 1))}…`;
}

function igBadge(text, extraClass = '') {
  return el('span', `ig-badge${extraClass ? ` ${extraClass}` : ''}`, text);
}

function buildIgChip(item) {
  const axis = IG_AXES[item.axis];
  const fmt = IG_FORMATS[item.format];
  const st = IG_STATUSES[item.status];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `ig-chip ig-chip--${axis.cls} ig-chip--st-${st.tone}${item.conflict ? ' is-conflict' : ''}${state.igSelectedId === item.id ? ' is-active' : ''}`;
  btn.dataset.igId = item.id;
  btn.title = `${axis.mark} ${axis.name} · ${fmt.label} · ${st.label} — ${item.title}`;
  btn.setAttribute('aria-label', `${item.time ? `${item.time} ` : ''}${item.title} (${axis.mark} ${axis.name}, ${fmt.label}, ${st.label})`);
  const dot = el('span', 'ig-chip__dot');
  dot.setAttribute('aria-hidden', 'true');
  const meta = el('span', 'ig-chip__meta', `${fmt.icon} ${fmt.label}${item.time ? ` ${item.time}` : ''}`);
  const title = el('span', 'ig-chip__title', item.title);
  btn.append(dot, meta, title);
  if (item.conflict) btn.appendChild(el('span', 'ig-chip__flag', '⚠'));
  return btn;
}

function buildIgListItem(item) {
  const axis = IG_AXES[item.axis];
  const fmt = IG_FORMATS[item.format];
  const st = IG_STATUSES[item.status];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `ig-item ig-item--${axis.cls}${state.igSelectedId === item.id ? ' is-active' : ''}${item.conflict ? ' is-conflict' : ''}`;
  btn.dataset.igId = item.id;

  const top = el('div', 'ig-item__top');
  top.appendChild(el('span', 'ig-item__date', `${igDateLabel(item.date)}${item.time ? ` · ${item.time}` : ''}`));
  top.appendChild(el('span', `ig-item__status ig-item__status--${st.tone}`, `${st.icon} ${st.label}`));

  const badges = el('div', 'ig-item__badges');
  badges.appendChild(igBadge(`${axis.mark} ${axis.name}`, `ig-badge--${axis.cls}`));
  badges.appendChild(igBadge(`${fmt.icon} ${fmt.label}`, 'ig-badge--format'));
  if (igIsPastIncomplete(item)) badges.appendChild(igBadge('⚠️ 지난 일정 미완료', 'ig-badge--overdue'));
  if (item.conflict) badges.appendChild(igBadge('⚠ 충돌', 'ig-badge--conflict'));

  const title = el('div', 'ig-item__title', item.title);
  btn.append(top, badges, title);
  if (item.hook) btn.appendChild(el('div', 'ig-item__hook', item.hook));
  return btn;
}

function renderIgFilters(monthKey) {
  const box = $('#igFilters');
  if (!box) return;
  const allCount = igItemsInMonth(monthKey, FILTER_ALL).length;
  const defs = [{ id: FILTER_ALL, label: '전체', count: allCount, cls: 'ig-filter--all' }].concat(
    IG_AXIS_ORDER.map((axisId) => ({
      id: axisId,
      label: `${IG_AXES[axisId].mark} ${IG_AXES[axisId].name}`,
      count: igItemsInMonth(monthKey, axisId).length,
      cls: `ig-filter--${IG_AXES[axisId].cls}`,
    })),
  );
  const frag = document.createDocumentFragment();
  for (const def of defs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filter ${def.cls}${state.instaAxis === def.id ? ' is-active' : ''}`;
    btn.dataset.igAxis = def.id;
    btn.setAttribute('aria-pressed', state.instaAxis === def.id ? 'true' : 'false');
    btn.appendChild(el('span', '', def.label));
    btn.appendChild(el('span', 'filter__count', String(def.count)));
    frag.appendChild(btn);
  }
  box.replaceChildren(frag);
}

function renderIgStatusFilters(monthKey) {
  const box = $('#igStatusFilters');
  if (!box) return;
  const base = igCalendar.filter((it) => it.date.startsWith(`${monthKey}-`) && (state.instaAxis === FILTER_ALL || it.axis === state.instaAxis));
  const frag = document.createDocumentFragment();
  for (const def of IG_STATUS_FILTERS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filter ig-sfilter ${def.cls}${state.instaStatus === def.id ? ' is-active' : ''}`;
    btn.dataset.igStatus = def.id;
    btn.setAttribute('aria-pressed', state.instaStatus === def.id ? 'true' : 'false');
    btn.appendChild(el('span', '', def.label));
    btn.appendChild(el('span', 'filter__count', String(base.filter((it) => igMatchesStatus(it, def.id)).length)));
    frag.appendChild(btn);
  }
  box.replaceChildren(frag);
}

function renderIgSummary(monthKey, visibleItems) {
  const box = $('#igMonthSummary');
  if (!box) return;
  const counts = {};
  for (const st of IG_STATUS_ORDER) counts[st] = 0;
  for (const it of visibleItems) counts[it.status] += 1;
  const frag = document.createDocumentFragment();
  frag.appendChild(el('span', 'ig-summary__label', '이번 달'));
  for (const stId of IG_STATUS_ORDER) {
    const st = IG_STATUSES[stId];
    const chip = el('span', `ig-stat ig-stat--${st.tone}${counts[stId] ? '' : ' is-zero'}`);
    chip.appendChild(el('span', 'ig-stat__icon', st.icon));
    chip.appendChild(document.createTextNode(`${st.label} `));
    chip.appendChild(el('strong', 'ig-stat__num', String(counts[stId])));
    frag.appendChild(chip);
  }
  box.replaceChildren(frag);
}

function renderIgGrid(monthKey) {
  const grid = $('#igGrid');
  if (!grid) return;
  const monthDate = igParseDateKey(`${monthKey}-01`);
  if (!monthDate) return;
  const year = monthDate.getFullYear();
  const monthIndex = monthDate.getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const startDow = new Date(year, monthIndex, 1).getDay();
  const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;
  const todayKey = igTodayKey();
  // v19: 필터 결과 모아 보기 모드에서는 특정 하루를 고른 게 아니므로 선택 네모박스를 찍지 않는다.
  const inFiltered = state.igFilterMode === 'filtered' && igHasActiveFilter();

  const frag = document.createDocumentFragment();
  for (let i = 0; i < totalCells; i += 1) {
    const dayOffset = i - startDow + 1;
    const cellDate = new Date(year, monthIndex, dayOffset);
    const out = dayOffset < 1 || dayOffset > daysInMonth;
    const dateKey = `${cellDate.getFullYear()}-${igPad2(cellDate.getMonth() + 1)}-${igPad2(cellDate.getDate())}`;
    const cell = el('div', 'ig-cell');
    cell.setAttribute('role', 'gridcell');
    if (out) cell.classList.add('is-out');
    if (dateKey === todayKey) cell.classList.add('is-today');
    if (!out) cell.dataset.igDay = dateKey;

    const dayItems = out ? [] : igVisibleItemsForDay(dateKey);
    const allDayItems = out ? [] : igCalendar.filter((it) => it.date === dateKey);
    // 필터가 켜져 있으면 날짜의 건수·미완료 표시도 필터에 맞는 일정 기준으로 보여 준다.
    const countItems = igHasActiveFilter() ? dayItems : allDayItems;
    if (countItems.length) cell.classList.add('has-items');
    const hasOverdue = !out && countItems.some((it) => igIsPastIncomplete(it, todayKey));
    if (hasOverdue) cell.classList.add('has-overdue');
    // 날짜를 직접 눌러 하루 보기('day')일 때만 선택 표시 — 필터 결과 모아 보기('filtered')에서는 첫 날짜에 네모박스를 찍지 않는다.
    const isSelected = !out && !inFiltered && dateKey === state.igDay;
    if (isSelected) cell.classList.add('is-selected');
    cell.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    if (dateKey === todayKey && !out) cell.setAttribute('aria-current', 'date');

    const top = el('div', 'ig-cell__top');
    if (out) {
      top.appendChild(el('span', 'ig-cell__num ig-cell__num--out', String(cellDate.getDate())));
    } else {
      const numBtn = document.createElement('button');
      numBtn.type = 'button';
      numBtn.className = 'ig-cell__num';
      numBtn.dataset.igDay = dateKey;
      numBtn.textContent = String(cellDate.getDate());
      numBtn.setAttribute('aria-label', `${monthIndex + 1}월 ${cellDate.getDate()}일 일정 보기`);
      numBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      top.appendChild(numBtn);
    }
    const tag = IG_DAY_TAGS[dateKey];
    if (tag) top.appendChild(el('span', 'ig-cell__tag', tag));
    if (countItems.length && !out) {
      const badge = el('span', 'ig-cell__count', String(countItems.length));
      badge.setAttribute('aria-hidden', 'true');
      top.appendChild(badge);
    }
    cell.appendChild(top);

    if (hasOverdue) {
      const warn = el('span', 'ig-cell__warn', '⚠');
      warn.title = '지난 일정 미완료';
      warn.setAttribute('aria-label', '지난 일정 미완료');
      top.appendChild(warn);
    }

    if (dayItems.length) {
      const chips = el('div', 'ig-cell__chips');
      for (const item of dayItems) chips.appendChild(buildIgChip(item));
      cell.appendChild(chips);
    }
    frag.appendChild(cell);
  }
  grid.replaceChildren(frag);
}

function renderIgList(visibleItems) {
  const list = $('#igList');
  if (!list) return;
  const frag = document.createDocumentFragment();
  const head = el('div', 'ig-list__head');
  head.appendChild(el('span', 'ig-list__title', '이번 달 일정 목록'));
  head.appendChild(el('span', 'ig-list__hint', '탭하면 상세·의견·수정 이력을 볼 수 있어요'));
  frag.appendChild(head);
  if (!visibleItems.length) {
    frag.appendChild(el('p', 'ig-empty', '이 달에는 아직 등록된 일정이 없어요.'));
  } else {
    for (const item of visibleItems) frag.appendChild(buildIgListItem(item));
  }
  list.replaceChildren(frag);
}

/** 날짜를 눌렀을 때 아래에 보이는 '이번 달 전체 목록'은 기본 숨김 — 작은 토글로만 연다. */
function renderIgMonthListToggle(visibleItems) {
  const btn = $('#igMonthListToggle');
  const list = $('#igList');
  if (!visibleItems.length) state.igShowMonthList = false;
  if (btn) {
    btn.hidden = !visibleItems.length;
    btn.setAttribute('aria-expanded', state.igShowMonthList ? 'true' : 'false');
    btn.textContent = state.igShowMonthList
      ? `📋 이번 달 전체 목록 접기 (${visibleItems.length}건)`
      : `📋 이번 달 전체 목록 보기 (${visibleItems.length}건)`;
  }
  if (list) list.hidden = !state.igShowMonthList;
}

function buildIgDetailHead(item) {
  const head = el('div', 'ig-detail__head');
  head.id = 'igDetailHead';
  const titleWrap = el('div', 'ig-detail__titlewrap');
  const dateRow = el('div', 'ig-detail__date');
  dateRow.appendChild(el('span', 'ig-detail__dateText', igFullDateLabel(item.date)));
  if (item.time) dateRow.appendChild(el('span', 'ig-detail__time', `⏰ ${item.time} 추천`));
  titleWrap.appendChild(dateRow);
  titleWrap.appendChild(el('h3', 'ig-detail__title', item.title));
  head.appendChild(titleWrap);
  // 같은 날 일정이 여러 건이거나 필터 결과 모드면 목록으로 돌아가는 버튼을 둔다.
  const inFiltered = state.igFilterMode === 'filtered' && igHasActiveFilter();
  if (inFiltered || igVisibleItemsForDay(item.date).length > 1) {
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.id = 'igDetailBack';
    backBtn.className = 'btn btn--soft btn--xs ig-detail__back';
    backBtn.textContent = inFiltered ? '← 필터 결과 목록' : `← ${Number(item.date.slice(5, 7))}월 ${Number(item.date.slice(8, 10))}일 목록`;
    backBtn.setAttribute('aria-label', inFiltered ? `${igFilterLabel()} 필터 결과 목록으로 돌아가기` : `${igDateLabel(item.date)} 일정 목록으로 돌아가기`);
    head.appendChild(backBtn);
  }
  return head;
}

function renderIgDetailBadges(item) {
  const box = $('#igDetailStatus');
  if (!box) return;
  const axis = IG_AXES[item.axis];
  const fmt = IG_FORMATS[item.format];
  const st = IG_STATUSES[item.status];
  const frag = document.createDocumentFragment();
  frag.appendChild(igBadge(`${axis.mark} ${axis.name}`, `ig-badge--${axis.cls}`));
  frag.appendChild(igBadge(`${fmt.icon} ${fmt.label}`, 'ig-badge--format'));
  frag.appendChild(igBadge(`${st.icon} ${st.label}`, `ig-badge--st-${st.tone}`));
  if (igIsPastIncomplete(item)) frag.appendChild(igBadge('⚠️ 지난 일정 미완료', 'ig-badge--overdue'));
  if (item.conflict) frag.appendChild(igBadge('⚠ 충돌 — 피클 확인 필요', 'ig-badge--conflict'));
  box.replaceChildren(frag);
}

function renderIgDetailBody(item) {
  const body = $('#igDetailBody');
  if (!body) return;
  const frag = document.createDocumentFragment();

  const dl = el('dl', 'ig-detail__fields');
  const rows = [
    ['훅 · 핵심 포인트', item.hook, '아직 훅이 없어요.'],
    ['실전 지혜 (정보 + 판단 기준)', item.wisdom, '아직 실전 지혜가 없어요.'],
    ['비고 · 근거 · 주의', item.note, '메모 없음'],
    ['담당자 (owner)', item.owner, '미지정'],
    ['검수자 (reviewer)', item.reviewer, '미지정'],
    ['발행 후 성과 (조회 · 저장 · 공유)', item.metrics, '아직 기록 없음 — 발행 후 조회·저장·공유 수치와 메모를 남겨 보세요.'],
  ];
  for (const [label, value, emptyText] of rows) {
    const wrap = el('div', 'ig-detail__field');
    wrap.appendChild(el('dt', 'ig-detail__label', label));
    const dd = el('dd', `ig-detail__value${value ? '' : ' is-empty'}`, value || emptyText);
    wrap.appendChild(dd);
    dl.appendChild(wrap);
  }
  frag.appendChild(dl);

  const meta = el('div', 'ig-detail__meta');
  meta.appendChild(el('span', '', `최초 등록 ${item.createdBy} · ${igFormatDateTime(item.createdAt) || '-'}`));
  meta.appendChild(el('span', '', `최근 수정 ${item.updatedBy} · ${igFormatDateTime(item.updatedAt) || '-'}`));
  meta.appendChild(el('span', 'ig-detail__id', `id: ${item.id}`));
  frag.appendChild(meta);

  if (!state.igEditing) {
    const actions = el('div', 'ig-detail__actions');
    const moveBtn = document.createElement('button');
    moveBtn.type = 'button';
    moveBtn.id = 'igMoveDateBtn';
    moveBtn.className = 'btn btn--soft btn--sm';
    moveBtn.textContent = '📅 날짜 옮기기';
    moveBtn.setAttribute('aria-label', '이 일정 날짜 옮기기');
    actions.appendChild(moveBtn);
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.id = 'igEditBtn';
    editBtn.className = 'btn btn--soft btn--sm';
    editBtn.textContent = '✏️ 수정';
    editBtn.setAttribute('aria-label', '이 일정 수정하기');
    actions.appendChild(editBtn);
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn--ghost btn--sm';
    addBtn.dataset.igAdd = '1';
    addBtn.textContent = '➕ 이 날짜에 대안 일정 추가';
    addBtn.setAttribute('aria-label', '이 날짜에 다른 의견의 일정 추가하기');
    actions.appendChild(addBtn);
    actions.appendChild(el('span', 'ig-detail__editHint', '팀원 누구나 수정할 수 있고, 수정 이력이 자동으로 남아요.'));
    frag.appendChild(actions);
  }
  body.replaceChildren(frag);
}

function renderIgHistory(item) {
  const sec = $('#igHistorySec');
  if (!sec) return;
  const frag = document.createDocumentFragment();
  const head = el('div', 'ig-sec__head');
  head.appendChild(el('h4', 'ig-sec__title', '📜 수정 이력'));
  head.appendChild(el('span', 'ig-sec__count', `${item.history.length}건`));
  frag.appendChild(head);
  const list = item.history.slice().sort((a, b) => (b.ts - a.ts) || b.id.localeCompare(a.id));
  if (!list.length) {
    frag.appendChild(el('p', 'ig-sec__empty', '아직 수정 이력이 없어요.'));
  } else {
    const ul = el('ul', 'ig-history');
    for (const h of list) {
      const who = igAuthorMeta(h.author);
      const li = el('li', `ig-history__item${h.conflict ? ' is-conflict' : ''}`);
      const top = el('div', 'ig-history__top');
      const dot = el('span', 'ig-history__dot');
      dot.style.background = who.dot;
      dot.setAttribute('aria-hidden', 'true');
      top.appendChild(dot);
      top.appendChild(el('span', 'ig-history__author', who.name));
      top.appendChild(el('span', 'ig-history__summary', h.summary));
      if (h.conflict) top.appendChild(igBadge('⚠ 충돌', 'ig-badge--conflict'));
      li.appendChild(top);
      const sub = el('div', 'ig-history__sub');
      sub.appendChild(el('time', 'ig-history__time', igFormatDateTime(h.ts) || '-'));
      if (h.reason) sub.appendChild(el('span', 'ig-history__reason', `사유: ${h.reason}`));
      li.appendChild(sub);
      ul.appendChild(li);
    }
    frag.appendChild(ul);
  }
  sec.replaceChildren(frag);
}

function buildIgCommentForm() {
  const form = document.createElement('form');
  form.id = 'igCommentForm';
  form.className = 'ig-comment-form';
  form.autocomplete = 'off';
  const sel = document.createElement('select');
  sel.id = 'igCommentAuthor';
  sel.className = 'select ig-comment-form__author';
  sel.setAttribute('aria-label', '의견 작성자');
  for (const a of IG_AUTHORS) {
    const opt = document.createElement('option');
    opt.value = a.name;
    opt.textContent = a.name;
    if (a.name === 'Kelly') opt.selected = true;
    sel.appendChild(opt);
  }
  const input = document.createElement('input');
  input.id = 'igCommentText';
  input.className = 'input ig-comment-form__text';
  input.type = 'text';
  input.maxLength = 500;
  input.placeholder = '이 일정에 대한 의견을 남겨 주세요 (예: 훅 문구 보강 의견, 업로드 시각 제안)';
  input.setAttribute('aria-label', '팀원 의견');
  const btn = document.createElement('button');
  btn.type = 'submit';
  btn.id = 'igCommentSend';
  btn.className = 'btn btn--primary btn--sm';
  btn.textContent = '등록';
  if (state.mode !== 'connected') { input.disabled = true; btn.disabled = true; }
  form.append(sel, input, btn);
  return form;
}

function renderIgComments(item) {
  const sec = $('#igCommentsSec');
  if (!sec) return;
  if (sec.dataset.forId !== item.id || !$('#igCommentForm', sec)) {
    sec.dataset.forId = item.id;
    sec.replaceChildren();
    const head = el('div', 'ig-sec__head');
    head.appendChild(el('h4', 'ig-sec__title', '💬 팀원 의견'));
    const countEl = el('span', 'ig-sec__count');
    countEl.id = 'igCommentCount';
    head.appendChild(countEl);
    sec.appendChild(head);
    const list = el('ul', 'ig-comments');
    list.id = 'igCommentsList';
    sec.appendChild(list);
    sec.appendChild(buildIgCommentForm());
  }
  const countEl = $('#igCommentCount');
  if (countEl) countEl.textContent = `${item.comments.length}건`;
  const list = $('#igCommentsList');
  if (list) {
    const frag = document.createDocumentFragment();
    if (!item.comments.length) {
      frag.appendChild(el('li', 'ig-comments__empty', '아직 의견이 없어요. 첫 의견을 남겨 보세요.'));
    } else {
      for (const c of item.comments) {
        const who = igAuthorMeta(c.author);
        const li = el('li', 'ig-comment');
        const top = el('div', 'ig-comment__top');
        const dot = el('span', 'ig-comment__dot');
        dot.style.background = who.dot;
        dot.setAttribute('aria-hidden', 'true');
        top.appendChild(dot);
        top.appendChild(el('span', 'ig-comment__author', who.name));
        top.appendChild(el('time', 'ig-comment__time', igFormatDateTime(c.ts) || '-'));
        li.appendChild(top);
        li.appendChild(el('p', 'ig-comment__text', c.text));
        frag.appendChild(li);
      }
    }
    list.replaceChildren(frag);
  }
  const text = $('#igCommentText');
  const send = $('#igCommentSend');
  if (text) text.disabled = state.mode !== 'connected';
  if (send) send.disabled = state.mode !== 'connected';
}

function igFormField(labelText, forId) {
  const wrap = el('div', 'ig-edit__field');
  const label = el('label', 'ig-edit__label', labelText);
  label.htmlFor = forId;
  wrap.appendChild(label);
  return wrap;
}

function buildIgSelect(id, map, order, selected) {
  const sel = document.createElement('select');
  sel.id = id;
  sel.className = 'select';
  for (const key of order) {
    const opt = document.createElement('option');
    opt.value = key;
    const m = map[key];
    opt.textContent = m.mark ? `${m.mark} ${m.name}` : `${m.icon || ''} ${m.label || key}`.trim();
    if (key === selected) opt.selected = true;
    sel.appendChild(opt);
  }
  return sel;
}

function buildIgTextInput(id, type, value, maxLength) {
  const input = document.createElement('input');
  input.id = id;
  input.className = 'input';
  input.type = type;
  if (maxLength) input.maxLength = maxLength;
  input.value = value || '';
  return input;
}

function buildIgTextArea(id, value, rows, maxLength, placeholder) {
  const ta = document.createElement('textarea');
  ta.id = id;
  ta.className = 'input ig-edit__textarea';
  ta.rows = rows;
  if (maxLength) ta.maxLength = maxLength;
  if (placeholder) ta.placeholder = placeholder;
  ta.value = value || '';
  return ta;
}

function buildIgEditForm(item) {
  const wrap = el('div', 'ig-edit');
  wrap.id = 'igEditWrap';
  const form = document.createElement('form');
  form.id = 'igEditForm';
  form.className = 'ig-edit__form';
  form.autocomplete = 'off';
  form.noValidate = true;

  const head = el('div', 'ig-edit__head');
  head.appendChild(el('h4', 'ig-edit__title', '✏️ 일정 수정'));
  head.appendChild(el('p', 'ig-edit__hint', '누가·언제·무엇을 고쳤는지 수정 이력에 자동으로 남아요. 수정 사유도 함께 적어 주세요.'));
  form.appendChild(head);

  const liveWarn = el('p', 'ig-conflict ig-conflict--live');
  liveWarn.id = 'igEditLiveWarn';
  liveWarn.hidden = true;
  form.appendChild(liveWarn);

  const grid = el('div', 'ig-edit__grid');
  const authorField = igFormField('수정자', 'igEditAuthor');
  const authorSel = document.createElement('select');
  authorSel.id = 'igEditAuthor';
  authorSel.className = 'select';
  for (const a of IG_AUTHORS) {
    const opt = document.createElement('option');
    opt.value = a.name;
    opt.textContent = a.name;
    if (a.name === 'Kelly') opt.selected = true;
    authorSel.appendChild(opt);
  }
  authorField.appendChild(authorSel);
  grid.appendChild(authorField);

  const statusField = igFormField('상태', 'igEditStatus');
  statusField.appendChild(buildIgSelect('igEditStatus', IG_STATUSES, IG_STATUS_ORDER, item.status));
  grid.appendChild(statusField);

  const dateField = igFormField('날짜', 'igEditDate');
  dateField.appendChild(buildIgTextInput('igEditDate', 'date', item.date));
  const dateQuick = el('div', 'ig-datequick');
  dateQuick.setAttribute('role', 'group');
  dateQuick.setAttribute('aria-label', '날짜 빠르게 옮기기');
  for (const [days, label] of [[1, '+1일'], [2, '+2일'], [3, '+3일'], [7, '+1주']]) {
    const qb = document.createElement('button');
    qb.type = 'button';
    qb.className = 'ig-datequick__btn';
    qb.dataset.igDateShift = String(days);
    qb.textContent = label;
    dateQuick.appendChild(qb);
  }
  dateField.appendChild(dateQuick);
  grid.appendChild(dateField);

  const timeField = igFormField('시간', 'igEditTime');
  timeField.appendChild(buildIgTextInput('igEditTime', 'time', item.time));
  grid.appendChild(timeField);

  const axisField = igFormField('축', 'igEditAxis');
  axisField.appendChild(buildIgSelect('igEditAxis', IG_AXES, IG_AXIS_ORDER, item.axis));
  grid.appendChild(axisField);

  const formatField = igFormField('포맷', 'igEditFormat');
  formatField.appendChild(buildIgSelect('igEditFormat', IG_FORMATS, IG_FORMAT_ORDER, item.format));
  grid.appendChild(formatField);

  const ownerField = igFormField('담당자 (owner)', 'igEditOwner');
  const ownerInput = buildIgTextInput('igEditOwner', 'text', item.owner, 40);
  ownerInput.placeholder = '예: 피클';
  ownerField.appendChild(ownerInput);
  grid.appendChild(ownerField);

  const reviewerField = igFormField('검수자 (reviewer)', 'igEditReviewer');
  const reviewerInput = buildIgTextInput('igEditReviewer', 'text', item.reviewer, 40);
  reviewerInput.placeholder = '예: 루나레나';
  reviewerField.appendChild(reviewerInput);
  grid.appendChild(reviewerField);
  form.appendChild(grid);

  const titleField = igFormField('제목', 'igEditTitle');
  titleField.appendChild(buildIgTextInput('igEditTitle', 'text', item.title, 200));
  form.appendChild(titleField);

  const hookField = igFormField('훅 · 핵심 포인트', 'igEditHook');
  hookField.appendChild(buildIgTextArea('igEditHook', item.hook, 2, 600, '첫 화면에서 던지는 한 줄'));
  form.appendChild(hookField);

  const wisdomField = igFormField('실전 지혜 (정보 + 판단 기준)', 'igEditWisdom');
  wisdomField.appendChild(buildIgTextArea('igEditWisdom', item.wisdom, 2, 600, '시청자가 가져가는 유용팁·판단 기준'));
  form.appendChild(wisdomField);

  const noteField = igFormField('비고 · 근거 · 주의', 'igEditNote');
  noteField.appendChild(buildIgTextArea('igEditNote', item.note, 3, 1500, '출처·팩트체크 메모, 대안 일정 등'));
  form.appendChild(noteField);

  const metricsField = igFormField('발행 후 성과 (조회 · 저장 · 공유 메모)', 'igEditMetrics');
  metricsField.appendChild(buildIgTextArea('igEditMetrics', item.metrics, 2, 600, '예: 조회 1,240 · 저장 35 · 공유 18 · 반응 메모'));
  form.appendChild(metricsField);

  const reasonField = igFormField('수정 사유', 'igEditReason');
  reasonField.appendChild(buildIgTextInput('igEditReason', 'text', '', 200));
  const reasonInput = $('#igEditReason', reasonField) || reasonField.querySelector('input');
  if (reasonInput) reasonInput.placeholder = '예: 후킹 문구 보강, 업로드 일정 조정';
  reasonField.appendChild(el('p', 'ig-edit__note', '수정 이력에 함께 기록돼요.'));
  form.appendChild(reasonField);

  const msg = el('p', 'field-msg');
  msg.id = 'igEditMsg';
  msg.setAttribute('aria-live', 'polite');
  form.appendChild(msg);

  const conflictBox = el('div', 'ig-conflict-box');
  conflictBox.id = 'igEditConflict';
  conflictBox.hidden = true;
  conflictBox.setAttribute('role', 'alert');
  form.appendChild(conflictBox);

  const actions = el('div', 'ig-edit__actions');
  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.id = 'igEditSave';
  saveBtn.className = 'btn btn--primary btn--sm';
  saveBtn.textContent = '저장';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.id = 'igEditCancel';
  cancelBtn.className = 'btn btn--ghost btn--sm';
  cancelBtn.textContent = '취소';
  actions.append(saveBtn, cancelBtn);
  form.appendChild(actions);

  wrap.appendChild(form);
  return wrap;
}

function fillIgEditForm(item) {
  const set = (id, value) => { const node = document.getElementById(id); if (node) node.value = value || ''; };
  set('igEditTitle', item.title);
  set('igEditDate', item.date);
  set('igEditTime', item.time);
  set('igEditHook', item.hook);
  set('igEditWisdom', item.wisdom);
  set('igEditNote', item.note);
  set('igEditOwner', item.owner);
  set('igEditReviewer', item.reviewer);
  set('igEditMetrics', item.metrics);
  const axisSel = document.getElementById('igEditAxis'); if (axisSel) axisSel.value = item.axis;
  const fmtSel = document.getElementById('igEditFormat'); if (fmtSel) fmtSel.value = item.format;
  const stSel = document.getElementById('igEditStatus'); if (stSel) stSel.value = item.status;
}

function updateIgEditConflictLive(item) {
  const warn = $('#igEditLiveWarn');
  if (!warn) return;
  if (!igEditCtx || item.updatedAt === igEditCtx.expectedUpdatedAt) {
    warn.hidden = true;
    return;
  }
  const last = item.history[item.history.length - 1];
  warn.hidden = false;
  warn.textContent = `그 사이 ${item.updatedBy}님이 수정했어요 (${igFormatDateTime(item.updatedAt)}${last ? ` · ${last.summary}` : ''}). 저장하면 충돌 확인을 거쳐요.`;
}

function buildIgDayItemButton(item, topLabel) {
  const axis = IG_AXES[item.axis];
  const fmt = IG_FORMATS[item.format];
  const st = IG_STATUSES[item.status];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `ig-dayitem ig-item--${axis.cls}${state.igSelectedId === item.id ? ' is-active' : ''}`;
  btn.dataset.igId = item.id;
  const top = el('div', 'ig-item__top');
  top.appendChild(el('span', 'ig-item__date', topLabel));
  top.appendChild(el('span', `ig-item__status ig-item__status--${st.tone}`, `${st.icon} ${st.label}`));
  const badges = el('div', 'ig-item__badges');
  badges.appendChild(igBadge(`${axis.mark} ${axis.name}`, `ig-badge--${axis.cls}`));
  badges.appendChild(igBadge(`${fmt.icon} ${fmt.label}`, 'ig-badge--format'));
  if (igIsPastIncomplete(item)) badges.appendChild(igBadge('⚠️ 지난 일정 미완료', 'ig-badge--overdue'));
  if (item.conflict) badges.appendChild(igBadge('⚠ 충돌', 'ig-badge--conflict'));
  btn.append(top, badges, el('div', 'ig-item__title', item.title));
  return btn;
}

function buildIgDayView(dateKey, items) {
  const frag = document.createDocumentFragment();
  const head = el('div', 'ig-detail__head');
  const titleWrap = el('div', 'ig-detail__titlewrap');
  titleWrap.appendChild(el('div', 'ig-detail__date', igFullDateLabel(dateKey)));
  titleWrap.appendChild(el('h3', 'ig-detail__title', `이 날의 일정 ${items.length}건`));
  head.appendChild(titleWrap);
  if (igHasActiveFilter()) {
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.id = 'igShowFiltered';
    allBtn.className = 'btn btn--soft btn--xs ig-detail__back';
    allBtn.textContent = '↩ 필터 결과 전체';
    allBtn.setAttribute('aria-label', `${igFilterLabel()} 필터에 맞는 날짜 전체 보기`);
    head.appendChild(allBtn);
  }
  frag.appendChild(head);
  frag.appendChild(el('p', 'ig-dayview__hint', '아래 일정을 누르면 상세·의견·수정 이력을 볼 수 있어요. 다른 의견이 있으면 새 일정으로 추가할 수 있어요.'));

  const listWrap = el('div', 'ig-daylist');
  for (const item of items) {
    listWrap.appendChild(buildIgDayItemButton(item, `${item.time || '시간 미정'}`));
  }
  frag.appendChild(listWrap);

  const actions = el('div', 'ig-dayview__actions');
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'btn btn--soft btn--sm';
  addBtn.dataset.igAdd = '1';
  addBtn.textContent = '➕ 이 날짜에 일정 추가';
  addBtn.setAttribute('aria-label', `${igDateLabel(dateKey)}에 새 일정 추가하기`);
  actions.appendChild(addBtn);
  frag.appendChild(actions);
  return frag;
}

/** 필터에 맞는 날짜들의 일정을 날짜순으로 모아 보여 주는 카드 (v18) */
function buildIgFilteredView(items, monthKey) {
  const frag = document.createDocumentFragment();
  const label = igFilterLabel();
  const head = el('div', 'ig-detail__head ig-fhead');
  const titleWrap = el('div', 'ig-detail__titlewrap');
  titleWrap.appendChild(el('div', 'ig-detail__date', `${monthKey.slice(0, 4)}년 ${Number(monthKey.slice(5, 7))}월 · 선택한 필터`));
  titleWrap.appendChild(el('h3', 'ig-detail__title', `${label} · ${items.length}건`));
  head.appendChild(titleWrap);
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.id = 'igFilterReset';
  resetBtn.className = 'btn btn--soft btn--xs ig-detail__back';
  resetBtn.textContent = '필터 해제';
  head.appendChild(resetBtn);
  frag.appendChild(head);
  frag.appendChild(el('p', 'ig-dayview__hint', '지금 고른 필터에 맞는 날짜만 날짜순으로 모았어요. 카드를 누르면 상세·수정·날짜 옮기기를 할 수 있고, 날짜를 직접 누르면 그 날만 볼 수 있어요.'));

  // 날짜별로 묶는다 (items 는 이미 날짜·시간순)
  const dates = [];
  const byDate = new Map();
  for (const item of items) {
    if (!byDate.has(item.date)) { byDate.set(item.date, []); dates.push(item.date); }
    byDate.get(item.date).push(item);
  }

  for (const dateKey of dates) {
    const dayItems = byDate.get(dateKey);
    const group = el('section', 'ig-fgroup');
    group.dataset.igGroup = dateKey;
    const gHead = el('div', 'ig-fgroup__head');
    const parsed = igParseDateKey(dateKey);
    const wd = parsed ? IG_WEEKDAYS[parsed.getDay()] : '';
    gHead.appendChild(el('span', 'ig-fgroup__date', `${Number(dateKey.slice(5, 7))}월 ${Number(dateKey.slice(8, 10))}일 (${wd})`));
    gHead.appendChild(el('span', 'ig-fgroup__count', `${dayItems.length}건`));
    const onlyBtn = document.createElement('button');
    onlyBtn.type = 'button';
    onlyBtn.className = 'btn btn--ghost btn--xs ig-fgroup__only';
    onlyBtn.dataset.igDay = dateKey;
    onlyBtn.textContent = `${Number(dateKey.slice(8, 10))}일만 보기`;
    onlyBtn.setAttribute('aria-label', `${igDateLabel(dateKey)} 일정만 보기`);
    gHead.appendChild(onlyBtn);
    group.appendChild(gHead);

    const listWrap = el('div', 'ig-daylist ig-fgroup__list');
    for (const item of dayItems) {
      listWrap.appendChild(buildIgDayItemButton(item, `${Number(dateKey.slice(5, 7))}/${Number(dateKey.slice(8, 10))} (${wd}) · ${item.time || '시간 미정'}`));
    }
    group.appendChild(listWrap);
    frag.appendChild(group);
  }
  return frag;
}

/** 이 달에는 필터에 맞는 일정이 없을 때 — 다른 달에 있으면 바로 갈 수 있는 버튼을 함께 보여 준다. */
function buildIgFilteredEmptyView(monthKey) {
  const frag = document.createDocumentFragment();
  const wrap = el('div', 'ig-nodata');
  const icon = el('div', 'ig-nodata__icon', '🔎');
  icon.setAttribute('aria-hidden', 'true');
  wrap.appendChild(icon);
  wrap.appendChild(el('div', 'ig-nodata__date', `${monthKey.slice(0, 4)}년 ${Number(monthKey.slice(5, 7))}월 · ${igFilterLabel()}`));
  wrap.appendChild(el('h3', 'ig-nodata__title', '이 달에는 필터에 맞는 일정이 없어요'));
  const otherMonths = igFilteredMonths().filter((m) => m.month !== monthKey);
  if (otherMonths.length) {
    wrap.appendChild(el('p', 'ig-nodata__desc', '다른 달에 맞는 일정이 있어요. 아래에서 바로 이동해 보세요.'));
    const row = el('div', 'ig-nodata__actions');
    for (const m of otherMonths) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn--soft btn--sm';
      b.dataset.igMonthJump = m.month;
      b.textContent = `${Number(m.month.slice(5, 7))}월 (${m.count}건)`;
      b.setAttribute('aria-label', `${m.month.slice(0, 4)}년 ${Number(m.month.slice(5, 7))}월 필터 결과 보기`);
      row.appendChild(b);
    }
    wrap.appendChild(row);
  } else {
    wrap.appendChild(el('p', 'ig-nodata__desc', '지금 고른 필터에 맞는 일정이 아직 없어요. 필터를 바꾸거나 전체로 되돌려 보세요.'));
  }
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.id = 'igFilterReset';
  resetBtn.className = 'btn btn--ghost btn--sm';
  resetBtn.textContent = '전체 필터 보기';
  wrap.appendChild(resetBtn);
  frag.appendChild(wrap);
  return frag;
}

/** 선택한 날짜에 일정이 0건일 때 보여 주는 '일정 없음' 상태 카드. */
function buildIgEmptyDayView(dateKey, allDayItems) {
  const frag = document.createDocumentFragment();
  const wrap = el('div', 'ig-nodata');
  const icon = el('div', 'ig-nodata__icon', '🗓️');
  icon.setAttribute('aria-hidden', 'true');
  wrap.appendChild(icon);
  wrap.appendChild(el('div', 'ig-nodata__date', igFullDateLabel(dateKey)));
  wrap.appendChild(el('h3', 'ig-nodata__title', '등록된 일정이 없습니다'));
  if (igHasActiveFilter()) {
    wrap.appendChild(el('p', 'ig-nodata__desc', allDayItems.length
      ? `지금 선택한 축·상태 필터에 맞는 일정은 없고, 다른 일정이 ${allDayItems.length}건 있어요.`
      : '이 날짜에는 지금 고른 필터에 맞는 일정이 없어요.'));
    const filteredBtn = document.createElement('button');
    filteredBtn.type = 'button';
    filteredBtn.className = 'btn btn--soft btn--sm';
    filteredBtn.id = 'igShowFiltered';
    filteredBtn.textContent = '↩ 필터에 맞는 날짜 전체 보기';
    filteredBtn.setAttribute('aria-label', `${igFilterLabel()} 필터에 맞는 날짜 전체 보기`);
    wrap.appendChild(filteredBtn);
    const showAllBtn = document.createElement('button');
    showAllBtn.type = 'button';
    showAllBtn.className = 'btn btn--ghost btn--sm';
    showAllBtn.id = 'igFilterReset';
    showAllBtn.textContent = '전체 필터 보기';
    wrap.appendChild(showAllBtn);
  } else {
    wrap.appendChild(el('p', 'ig-nodata__desc', '아직 잡힌 일정이 없어요. 다른 날짜를 눌러 보거나, 이 날짜에 새 일정을 제안해 보세요.'));
  }
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'btn btn--primary btn--sm ig-nodata__btn';
  addBtn.dataset.igAdd = '1';
  addBtn.textContent = '➕ 이 날짜에 일정 추가';
  addBtn.setAttribute('aria-label', `${igDateLabel(dateKey)}에 새 일정 추가하기`);
  wrap.appendChild(addBtn);
  frag.appendChild(wrap);
  return frag;
}

function renderIgDetail() {
  const root = $('#igDetail');
  if (!root) return;

  const day = state.igDay;
  if (!day) {
    root.hidden = true;
    root.dataset.forId = '';
    root.replaceChildren();
    return;
  }

  const filteredMode = state.igFilterMode === 'filtered' && igHasActiveFilter();
  const monthKey = igCurrentMonth();
  const filteredItems = filteredMode ? igFilteredItemsInMonth(monthKey) : [];
  const items = filteredMode ? filteredItems : igVisibleItemsForDay(day);
  const allDayItems = igCalendar.filter((it) => it.date === day);

  // 고른 일정이 지금 보이는 목록(필터 결과 또는 그 날)에 없으면 상세 선택만 푼다.
  if (state.igSelectedId && !items.some((it) => it.id === state.igSelectedId)) {
    state.igSelectedId = null;
    igResetDetailState();
  }

  if (filteredMode) {
    // 필터 결과 모드: 고른 일정이 없으면 이 달의 필터에 맞는 날짜·일정을 날짜순으로 모아 보여 준다.
    if (!state.igSelectedId) {
      root.hidden = false;
      root.dataset.forId = '';
      root.replaceChildren(items.length ? buildIgFilteredView(items, monthKey) : buildIgFilteredEmptyView(monthKey));
      return;
    }
  } else {
    // 일정 0건 → '일정 없음' 상태 카드
    if (!items.length) {
      root.hidden = false;
      root.dataset.forId = '';
      root.replaceChildren(buildIgEmptyDayView(day, allDayItems));
      return;
    }

    // 일정 1건 → 그 일정 상세를 바로 보여 준다.
    if (items.length === 1 && state.igSelectedId !== items[0].id) {
      state.igSelectedId = items[0].id;
      igResetDetailState();
    }

    // 일정 여러 건 & 고른 일정 없음 → 그 날의 일정 목록만 표시한다.
    const dayItem = state.igSelectedId ? items.find((it) => it.id === state.igSelectedId) : null;
    if (!dayItem) {
      root.hidden = false;
      root.dataset.forId = '';
      root.replaceChildren(buildIgDayView(day, items));
      return;
    }
  }

  const item = state.igSelectedId ? items.find((it) => it.id === state.igSelectedId) : null;
  if (!item) {
    root.hidden = true;
    root.dataset.forId = '';
    root.replaceChildren();
    return;
  }
  root.hidden = false;

  if (root.dataset.forId !== item.id) {
    root.dataset.forId = item.id;
    root.replaceChildren();
    const head = el('div', '');
    head.id = 'igDetailHead'; // replaced below by rebuild
    const status = el('div', 'ig-detail__status');
    status.id = 'igDetailStatus';
    const body = el('div', 'ig-detail__body');
    body.id = 'igDetailBody';
    const historySec = el('section', 'ig-sec');
    historySec.id = 'igHistorySec';
    const commentsSec = el('section', 'ig-sec');
    commentsSec.id = 'igCommentsSec';
    root.append(head, status, body, historySec, commentsSec);
    state.igEditing = false;
    igEditCtx = null;
    state.igConflict = null;
    igPendingSave = null;
  }

  // 헤더·배지·본문은 최신 데이터로 갱신 (의견 입력칸과 수정 폼은 유지)
  const oldHead = $('#igDetailHead');
  if (oldHead) oldHead.replaceWith(buildIgDetailHead(item));
  renderIgDetailBadges(item);
  renderIgDetailBody(item);

  // 수정 폼: 편집 중이면 유지(없을 때만 생성), 아니면 제거
  let editWrap = $('#igEditWrap', root);
  if (state.igEditing) {
    if (!editWrap) {
      const formNode = buildIgEditForm(item);
      const bodyEl = $('#igDetailBody', root);
      if (bodyEl && bodyEl.parentNode) bodyEl.parentNode.insertBefore(formNode, bodyEl.nextSibling);
      else root.appendChild(formNode);
      editWrap = formNode;
    }
    updateIgEditConflictLive(item);
  } else if (editWrap) {
    editWrap.remove();
  }

  renderIgHistory(item);
  renderIgComments(item);
}

/** 선택한 날짜에 새 일정을 제안·등록하는 폼. 날짜는 선택한 날(selectedDate)로 미리 채운다. */
function buildIgAddForm(dateKey) {
  const wrap = el('div', 'ig-edit ig-add');
  wrap.id = 'igAddWrap';
  const form = document.createElement('form');
  form.id = 'igAddForm';
  form.className = 'ig-edit__form';
  form.autocomplete = 'off';
  form.noValidate = true;

  const head = el('div', 'ig-edit__head');
  head.appendChild(el('h4', 'ig-edit__title', `➕ 새 일정 추가 — ${igFullDateLabel(dateKey)}`));
  head.appendChild(el('p', 'ig-edit__hint', '팀원 누구나 다른 의견의 일정을 제안·등록할 수 있어요. 등록하면 달력에 바로 표시되고, 누가·왜 등록했는지 생성 이력이 남아요.'));
  form.appendChild(head);

  const grid = el('div', 'ig-edit__grid');
  const authorField = igFormField('작성자', 'igAddAuthor');
  const authorSel = document.createElement('select');
  authorSel.id = 'igAddAuthor';
  authorSel.className = 'select';
  for (const a of IG_AUTHORS) {
    const opt = document.createElement('option');
    opt.value = a.name;
    opt.textContent = a.name;
    if (a.name === 'Kelly') opt.selected = true;
    authorSel.appendChild(opt);
  }
  authorField.appendChild(authorSel);
  grid.appendChild(authorField);

  const statusField = igFormField('상태', 'igAddStatus');
  statusField.appendChild(buildIgSelect('igAddStatus', IG_STATUSES, IG_STATUS_ORDER, 'plan'));
  grid.appendChild(statusField);

  const dateField = igFormField('날짜', 'igAddDate');
  dateField.appendChild(buildIgTextInput('igAddDate', 'date', dateKey));
  grid.appendChild(dateField);

  const timeField = igFormField('추천 시각 (선택)', 'igAddTime');
  const timeInput = buildIgTextInput('igAddTime', 'text', '', 5);
  timeInput.placeholder = '예: 19:30';
  timeField.appendChild(timeInput);
  grid.appendChild(timeField);

  const axisField = igFormField('축', 'igAddAxis');
  const axisDefault = state.instaAxis === FILTER_ALL ? '2' : state.instaAxis;
  axisField.appendChild(buildIgSelect('igAddAxis', IG_AXES, IG_AXIS_ORDER, axisDefault));
  grid.appendChild(axisField);

  const formatField = igFormField('포맷', 'igAddFormat');
  formatField.appendChild(buildIgSelect('igAddFormat', IG_FORMATS, IG_FORMAT_ORDER, 'reel'));
  grid.appendChild(formatField);

  const ownerField = igFormField('담당자 (owner)', 'igAddOwner');
  const ownerInput = buildIgTextInput('igAddOwner', 'text', '', 40);
  ownerInput.placeholder = '예: 피클';
  ownerField.appendChild(ownerInput);
  grid.appendChild(ownerField);

  const reviewerField = igFormField('검수자 (reviewer)', 'igAddReviewer');
  const reviewerInput = buildIgTextInput('igAddReviewer', 'text', '', 40);
  reviewerInput.placeholder = '예: 루나레나';
  reviewerField.appendChild(reviewerInput);
  grid.appendChild(reviewerField);
  form.appendChild(grid);

  const titleField = igFormField('제목', 'igAddTitle');
  titleField.appendChild(buildIgTextInput('igAddTitle', 'text', '', 200));
  form.appendChild(titleField);

  const hookField = igFormField('훅 · 핵심 포인트', 'igAddHook');
  hookField.appendChild(buildIgTextArea('igAddHook', '', 2, 600, '첫 화면에서 던지는 한 줄'));
  form.appendChild(hookField);

  const wisdomField = igFormField('실전 지혜 (정보 + 판단 기준)', 'igAddWisdom');
  wisdomField.appendChild(buildIgTextArea('igAddWisdom', '', 2, 600, '시청자가 가져가는 유용팁·판단 기준'));
  form.appendChild(wisdomField);

  const noteField = igFormField('비고 · 근거 · 주의', 'igAddNote');
  noteField.appendChild(buildIgTextArea('igAddNote', '', 3, 1500, '출처·팩트체크 메모, 대안 일정 제안 이유 등'));
  form.appendChild(noteField);

  const metricsField = igFormField('발행 후 성과 (조회 · 저장 · 공유 메모)', 'igAddMetrics');
  metricsField.appendChild(buildIgTextArea('igAddMetrics', '', 2, 600, '발행 후 기록 (선택) — 예: 조회 1,240 · 저장 35 · 공유 18'));
  form.appendChild(metricsField);

  const reasonField = igFormField('제안 사유', 'igAddReason');
  const reasonInput = buildIgTextInput('igAddReason', 'text', '', 200);
  reasonInput.placeholder = '예: 기존 일정과 다른 관점 제안, 주제가 겹치지 않게';
  reasonField.appendChild(reasonInput);
  reasonField.appendChild(el('p', 'ig-edit__note', '생성 이력에 함께 기록돼요.'));
  form.appendChild(reasonField);

  const msg = el('p', 'field-msg');
  msg.id = 'igAddMsg';
  msg.setAttribute('aria-live', 'polite');
  form.appendChild(msg);

  const actions = el('div', 'ig-edit__actions');
  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.id = 'igAddSave';
  saveBtn.className = 'btn btn--primary btn--sm';
  saveBtn.textContent = '등록';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.id = 'igAddCancel';
  cancelBtn.className = 'btn btn--ghost btn--sm';
  cancelBtn.textContent = '취소';
  actions.append(saveBtn, cancelBtn);
  form.appendChild(actions);

  wrap.appendChild(form);
  return wrap;
}

function renderIgAdd() {
  const root = $('#igAdd');
  if (!root) return;
  if (!state.igAdding || !state.igDay) {
    root.hidden = true;
    root.dataset.forDate = '';
    root.replaceChildren();
    return;
  }
  root.hidden = false;
  if (root.dataset.forDate !== state.igDay) {
    root.dataset.forDate = state.igDay;
    root.replaceChildren(buildIgAddForm(state.igDay));
  }
}

function renderInsta() {
  const panel = $('#panel-insta');
  if (!panel) return;
  if (!state.instaMonth) state.instaMonth = igMonthKeyOf(new Date());
  const monthKey = igCurrentMonth();
  if (state.igFilterMode === 'filtered' && !igHasActiveFilter()) state.igFilterMode = 'day';
  // 선택 날짜(selectedDate)는 그 달 안의 하루로 유지: 없거나 달이 바뀌었으면 기본 날(오늘 → 첫 일정일 → 1일)
  if (!state.igDay || !state.igDay.startsWith(`${monthKey}-`)) {
    state.igDay = igDefaultDayForMonth(monthKey);
    state.igSelectedId = null;
    state.igAdding = false;
    igResetDetailState();
  }
  const label = $('#igMonthLabel');
  if (label) label.textContent = `${monthKey.slice(0, 4)}년 ${Number(monthKey.slice(5, 7))}월`;
  renderIgFilters(monthKey);
  renderIgStatusFilters(monthKey);
  const visible = igItemsInMonth(monthKey, state.instaAxis);
  renderIgSummary(monthKey, visible);
  renderIgGrid(monthKey);
  renderIgList(visible);
  renderIgMonthListToggle(visible);
  renderIgDetail();
  renderIgAdd();
}

function scrollIgDetailIntoView() {
  const detail = $('#igDetail');
  if (!detail || detail.hidden) return;
  requestAnimationFrame(() => detail.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

function openIgDay(dateKey) {
  const items = igVisibleItemsForDay(dateKey);
  state.igDay = dateKey;
  // 달력에서 날짜를 직접 눌렀으면 그 날만 보는 'day' 모드 (필터는 그대로 유지)
  state.igFilterMode = 'day';
  state.igSelectedId = items.length === 1 ? items[0].id : null;
  state.igAdding = false;
  state.igShowMonthList = false;
  igResetDetailState();
  renderInsta();
  scrollIgDetailIntoView();
}

function openIgItem(id) {
  const item = igItemById(id);
  if (!item) return;
  state.instaMonth = item.date.slice(0, 7);
  state.igDay = item.date;
  state.igSelectedId = item.id;
  state.igAdding = false;
  state.igShowMonthList = false;
  igResetDetailState();
  renderInsta();
  scrollIgDetailIntoView();
}

/** 일정 상세에서 그 날짜 화면(여러 건이면 그 날의 목록) 또는 필터 결과 목록으로 되돌아간다. */
function closeIgDetail() {
  if (!state.igDay) return;
  if (state.igFilterMode === 'filtered' && igHasActiveFilter()) {
    state.igSelectedId = null;
    igResetDetailState();
    renderInsta();
    return;
  }
  if (igVisibleItemsForDay(state.igDay).length === 1) return;
  state.igSelectedId = null;
  igResetDetailState();
  renderInsta();
}

function startIgEdit() {
  const item = igItemById(state.igSelectedId);
  if (!item) return;
  state.igAdding = false;
  state.igEditing = true;
  state.igConflict = null;
  igEditCtx = { id: item.id, expectedUpdatedAt: item.updatedAt };
  igPendingSave = null;
  renderInsta();
  requestAnimationFrame(() => {
    const title = $('#igEditTitle');
    const wrap = $('#igEditWrap');
    if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (title) title.focus();
  });
}

function cancelIgEdit() {
  state.igEditing = false;
  state.igConflict = null;
  igEditCtx = null;
  igPendingSave = null;
  renderInsta();
}

/** 상세의 '📅 날짜 옮기기' — 수정 폼을 열고 날짜 입력으로 바로 초점을 옮긴다(모바일 빠른 이동). */
function startIgMoveDate() {
  const item = igItemById(state.igSelectedId);
  if (!item) return;
  startIgEdit();
  requestAnimationFrame(() => {
    const dateInput = $('#igEditDate');
    if (!dateInput) return;
    dateInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    dateInput.focus();
    if (typeof dateInput.select === 'function') dateInput.select();
  });
}

/** 선택한 날짜에 새 일정(대안·추가)을 등록하는 폼을 연다. */
function startIgAdd() {
  if (!state.igDay) return;
  state.igAdding = true;
  igResetDetailState();
  renderInsta();
  requestAnimationFrame(() => {
    const wrap = $('#igAdd');
    if (wrap && !wrap.hidden) wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const title = $('#igAddTitle');
    if (title) title.focus();
  });
}

function cancelIgAdd() {
  state.igAdding = false;
  renderInsta();
}


function summarizeIgChanges(before, after) {
  const parts = [];
  if (before.date !== after.date) parts.push(`날짜: ${before.date} → ${after.date}`);
  if ((before.time || '') !== (after.time || '')) parts.push(`시간: ${before.time || '없음'} → ${after.time || '없음'}`);
  if (before.title !== after.title) parts.push(`제목: "${igShortText(before.title, 20)}" → "${igShortText(after.title, 20)}"`);
  if (before.axis !== after.axis) parts.push(`축: ${IG_AXES[before.axis].mark} ${IG_AXES[before.axis].name} → ${IG_AXES[after.axis].mark} ${IG_AXES[after.axis].name}`);
  if (before.format !== after.format) parts.push(`포맷: ${IG_FORMATS[before.format].label} → ${IG_FORMATS[after.format].label}`);
  if (before.status !== after.status) parts.push(`상태: ${IG_STATUSES[before.status].label} → ${IG_STATUSES[after.status].label}`);
  if ((before.hook || '') !== (after.hook || '')) parts.push('훅·핵심 포인트 수정');
  if ((before.wisdom || '') !== (after.wisdom || '')) parts.push('실전 지혜 수정');
  if ((before.note || '') !== (after.note || '')) parts.push('비고·근거 수정');
  if ((before.owner || '') !== (after.owner || '')) parts.push(`담당자: ${before.owner || '미지정'} → ${after.owner || '미지정'}`);
  if ((before.reviewer || '') !== (after.reviewer || '')) parts.push(`검수자: ${before.reviewer || '미지정'} → ${after.reviewer || '미지정'}`);
  if ((before.metrics || '') !== (after.metrics || '')) parts.push('발행 후 성과(metrics) 기록');
  return parts.join(' · ').slice(0, 380);
}

function showIgConflictBox(latest, next, author, reason, latestNorm) {
  const box = $('#igEditConflict');
  if (!box) return;
  const last = latestNorm && latestNorm.history.length ? latestNorm.history[latestNorm.history.length - 1] : null;
  igPendingSave = { id: igEditCtx.id, next, author, reason, latest, latestNorm };
  box.hidden = false;
  box.replaceChildren();
  box.appendChild(el('p', 'ig-conflict-box__title', '⚠ 다른 팀원이 먼저 수정했어요 — 덮어쓰기 전에 확인해 주세요.'));
  box.appendChild(el('p', 'ig-conflict-box__desc', `최신 수정: ${latestNorm ? latestNorm.updatedBy : '알 수 없음'} · ${igFormatDateTime(latestNorm ? latestNorm.updatedAt : 0)}${last ? ` · ${last.summary}` : ''}`));
  box.appendChild(el('p', 'ig-conflict-box__desc', '그래도 내 수정으로 저장하면 이 일정에 ⚠ 충돌 표시가 남고, 피클(팀장)이 근거를 대조해 정리해요.'));
  const btns = el('div', 'ig-conflict-box__actions');
  const reloadBtn = document.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.id = 'igConflictReload';
  reloadBtn.className = 'btn btn--soft btn--sm';
  reloadBtn.textContent = '최신 내용 불러오기';
  const overwriteBtn = document.createElement('button');
  overwriteBtn.type = 'button';
  overwriteBtn.id = 'igConflictOverwrite';
  overwriteBtn.className = 'btn btn--dark btn--sm';
  overwriteBtn.textContent = '충돌 표시하고 내 수정 저장';
  btns.append(reloadBtn, overwriteBtn);
  box.appendChild(btns);
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function readIgEditForm() {
  const val = (id) => { const n = document.getElementById(id); return n ? String(n.value || '').trim() : ''; };
  const title = val('igEditTitle');
  const date = val('igEditDate');
  const time = val('igEditTime');
  const next = {
    date,
    time: time ? time.slice(0, 5) : '',
    title: title.slice(0, 200),
    axis: val('igEditAxis') || '2',
    format: val('igEditFormat') || 'reel',
    status: val('igEditStatus') || 'plan',
    hook: val('igEditHook').slice(0, 600),
    wisdom: val('igEditWisdom').slice(0, 600),
    note: val('igEditNote').slice(0, 1500),
    owner: val('igEditOwner').slice(0, 40),
    reviewer: val('igEditReviewer').slice(0, 40),
    metrics: val('igEditMetrics').slice(0, 600),
  };
  if (!Object.prototype.hasOwnProperty.call(IG_AXES, next.axis)) next.axis = '2';
  if (!Object.prototype.hasOwnProperty.call(IG_FORMATS, next.format)) next.format = 'reel';
  if (!Object.prototype.hasOwnProperty.call(IG_STATUSES, next.status)) next.status = 'plan';
  return { next, author: normalizeIgAuthor(val('igEditAuthor') || 'Kelly'), reason: val('igEditReason').slice(0, 200) };
}

function igEditFail(text) {
  const msg = $('#igEditMsg');
  if (msg) { msg.textContent = text; msg.className = 'field-msg is-error'; }
  toast(text);
}

async function submitIgEdit() {
  if (!canWrite()) return;
  const ctx = igEditCtx;
  if (!ctx) return;
  const { next, author, reason } = readIgEditForm();
  const msg = $('#igEditMsg');
  if (msg) { msg.textContent = ''; msg.className = 'field-msg'; }
  if (!next.title) { igEditFail('제목을 입력해 주세요.'); const t = $('#igEditTitle'); if (t) t.focus(); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next.date) || !igParseDateKey(next.date)) { igEditFail('날짜를 올바르게 입력해 주세요.'); return; }
  if (next.time && !/^\d{2}:\d{2}$/.test(next.time)) { igEditFail('시간을 HH:MM 형식으로 입력해 주세요.'); return; }

  const saveBtn = $('#igEditSave');
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '확인 중…'; }
  try {
    let latest;
    try {
      latest = await dbFetch(`${DB_ROOT}/ig_calendar/${encodeURIComponent(ctx.id)}`);
    } catch (err) {
      handleWriteError(err, '최신 내용을 확인하지 못했어요. 연결 상태를 확인해 주세요.');
      return;
    }
    if (!latest || typeof latest !== 'object') { igEditFail('이 일정을 찾을 수 없어요. 목록을 새로 불러와 주세요.'); return; }
    const latestNorm = snapshotToIgCalendar({ [ctx.id]: latest })[0] || null;
    if (!latestNorm) { igEditFail('이 일정을 찾을 수 없어요.'); return; }
    const latestUpdatedAt = toFiniteNumber(latest.updatedAt) || toFiniteNumber(latest.createdAt);
    if (latestUpdatedAt !== ctx.expectedUpdatedAt) {
      showIgConflictBox(latest, next, author, reason, latestNorm);
      if (msg) { msg.textContent = ''; msg.className = 'field-msg'; }
      return;
    }
    const diff = summarizeIgChanges(latestNorm, next);
    if (!diff) {
      if (msg) { msg.textContent = '변경된 내용이 없어요.'; msg.className = 'field-msg field-msg--muted'; }
      toast('변경된 내용이 없어요.');
      return;
    }
    await saveIgEdit(ctx.id, next, author, reason, diff, false);
  } catch (err) {
    handleWriteError(err, '수정 내용을 저장하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
  } finally {
    if (saveBtn && saveBtn.isConnected) { saveBtn.disabled = state.mode !== 'connected'; saveBtn.textContent = '저장'; }
  }
}

async function saveIgEdit(id, next, author, reason, summary, conflict) {
  const now = Date.now();
  const body = { ...next, updatedBy: author, updatedAt: now };
  if (conflict) body.conflict = true;
  await dbFetch(`${DB_ROOT}/ig_calendar/${encodeURIComponent(id)}`, { method: 'PATCH', body });
  await dbFetch(`${DB_ROOT}/ig_calendar/${encodeURIComponent(id)}/history`, {
    method: 'POST',
    body: {
      author,
      ts: now,
      summary: (conflict ? `[충돌 후 덮어쓰기] ${summary}` : summary).slice(0, 400),
      reason: reason || '',
      conflict: conflict === true,
    },
  });

  state.igEditing = false;
  state.igConflict = null;
  igEditCtx = null;
  igPendingSave = null;
  // 날짜를 바꿔 저장했으면 그 날짜로 따라가 선택을 유지한다.
  state.instaMonth = next.date.slice(0, 7);
  state.igDay = next.date;
  state.igSelectedId = id;
  // 필터 결과 모드에서 수정한 결과가 더 이상 필터에 맞지 않으면 그 날짜 화면으로 보여 준다.
  if (state.igFilterMode === 'filtered') {
    const stillMatches = (state.instaAxis === FILTER_ALL || next.axis === state.instaAxis) && igMatchesStatus(next, state.instaStatus);
    if (!stillMatches) state.igFilterMode = 'day';
  }
  toast(conflict ? '충돌로 표시하고 저장했어요. 피클(팀장)이 정리할 수 있어요.' : '수정 내용을 저장했어요.');

  await refreshNow('ig', { await: true, silent: true }); // 일정 쓰기 성공 직후 해당 목록을 즉시 1회 재조회
  renderInsta();
}

async function submitIgComment() {
  if (!canWrite()) return;
  const id = state.igSelectedId;
  if (!id) return;
  const input = $('#igCommentText');
  const authorSel = $('#igCommentAuthor');
  const btn = $('#igCommentSend');
  const text = input ? input.value.trim() : '';
  if (!text) { toast('의견 내용을 입력해 주세요.'); if (input) input.focus(); return; }
  const author = normalizeIgAuthor(authorSel ? authorSel.value : 'Kelly');
  if (btn) { btn.disabled = true; btn.textContent = '등록 중…'; }
  try {
    await dbFetch(`${DB_ROOT}/ig_calendar/${encodeURIComponent(id)}/comments`, {
      method: 'POST',
      body: { author, ts: Date.now(), text: text.slice(0, 500) },
    });
    if (input && input.value.trim() === text) input.value = '';
    toast('의견을 등록했어요.');
    await refreshNow('ig', { await: true, silent: true }); // 일정 쓰기 성공 직후 해당 목록을 즉시 1회 재조회
    renderInsta();
  } catch (err) {
    handleWriteError(err, '의견을 등록하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
  } finally {
    if (btn && btn.isConnected) {
      btn.textContent = '등록';
      btn.disabled = state.mode !== 'connected';
    }
  }
}

function readIgAddForm() {
  const val = (id) => { const n = document.getElementById(id); return n ? String(n.value || '').trim() : ''; };
  const rawTime = val('igAddTime');
  const timeMatch = rawTime.match(/^(\d{1,2}):(\d{2})$/);
  const next = {
    date: val('igAddDate'),
    time: timeMatch ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}` : rawTime,
    title: val('igAddTitle').slice(0, 200),
    axis: val('igAddAxis') || '2',
    format: val('igAddFormat') || 'reel',
    status: val('igAddStatus') || 'plan',
    hook: val('igAddHook').slice(0, 600),
    wisdom: val('igAddWisdom').slice(0, 600),
    note: val('igAddNote').slice(0, 1500),
    owner: val('igAddOwner').slice(0, 40),
    reviewer: val('igAddReviewer').slice(0, 40),
    metrics: val('igAddMetrics').slice(0, 600),
  };
  if (!Object.prototype.hasOwnProperty.call(IG_AXES, next.axis)) next.axis = '2';
  if (!Object.prototype.hasOwnProperty.call(IG_FORMATS, next.format)) next.format = 'reel';
  if (!Object.prototype.hasOwnProperty.call(IG_STATUSES, next.status)) next.status = 'plan';
  return { next, author: normalizeIgAuthor(val('igAddAuthor') || 'Kelly'), reason: val('igAddReason').slice(0, 200) };
}

function igAddFail(text) {
  const msg = $('#igAddMsg');
  if (msg) { msg.textContent = text; msg.className = 'field-msg is-error'; }
  toast(text);
}

async function submitIgAdd() {
  if (!canWrite()) return;
  if (!state.igDay) return;
  const msg = $('#igAddMsg');
  if (msg) { msg.textContent = ''; msg.className = 'field-msg'; }
  const { next, author, reason } = readIgAddForm();
  if (!next.title) { igAddFail('제목을 입력해 주세요.'); const t = $('#igAddTitle'); if (t) t.focus(); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next.date) || !igParseDateKey(next.date)) { igAddFail('날짜를 올바르게 입력해 주세요.'); return; }
  if (next.time && !/^\d{2}:\d{2}$/.test(next.time)) { igAddFail('시간을 HH:MM 형식으로 입력해 주세요.'); return; }

  const saveBtn = $('#igAddSave');
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '등록 중…'; }
  const now = Date.now();
  let id = newIgId(next.date);
  while (igItemById(id)) id = newIgId(next.date);
  const body = {
    id,
    ...next,
    conflict: false,
    createdBy: author,
    createdAt: now,
    updatedBy: author,
    updatedAt: now,
  };
  let created = false;
  try {
    try {
      await dbFetch(`${DB_ROOT}/ig_calendar/${encodeURIComponent(id)}`, { method: 'PUT', body });
      created = true;
    } catch (err) {
      handleWriteError(err, '일정을 등록하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
      return;
    }
    try {
      await dbFetch(`${DB_ROOT}/ig_calendar/${encodeURIComponent(id)}/history`, {
        method: 'POST',
        body: { author, ts: now, summary: '생성(일정 제안/등록)', reason: reason || '', conflict: false },
      });
    } catch (_err) {
      toast('일정은 등록됐지만 생성 이력을 남기지 못했어요. 새로고침 후 수정 이력에서 다시 확인해 주세요.');
    }

    state.igAdding = false;
    state.instaMonth = next.date.slice(0, 7);
    state.igDay = next.date;
    state.igSelectedId = id;
    state.igShowMonthList = false;
    if (state.igFilterMode === 'filtered') {
      const stillMatches = (state.instaAxis === FILTER_ALL || next.axis === state.instaAxis) && igMatchesStatus(next, state.instaStatus);
      if (!stillMatches) state.igFilterMode = 'day';
    }
    igResetDetailState();
    if (created) toast('이 날짜에 새 일정을 등록했어요.');

    await refreshNow('ig', { await: true, silent: true }); // 일정 쓰기 성공 직후 해당 목록을 즉시 1회 재조회
    renderInsta();
    scrollIgDetailIntoView();
  } finally {
    if (saveBtn && saveBtn.isConnected) {
      saveBtn.disabled = state.mode !== 'connected';
      saveBtn.textContent = '등록';
    }
  }
}

function shiftIgMonth(delta) {
  const cur = igCurrentMonth();
  const d = igParseDateKey(`${cur}-01`) || new Date();
  const next = new Date(d.getFullYear(), d.getMonth() + delta, 1);
  state.instaMonth = igMonthKeyOf(next);
  state.igDay = igDefaultDayForMonth(state.instaMonth);
  state.igSelectedId = null;
  state.igAdding = false;
  state.igShowMonthList = false;
  igResetDetailState();
  // 필터 결과 모드로 달을 넘기면 그 달의 필터에 맞는 첫 날짜를 선택한다.
  if (state.igFilterMode === 'filtered' && igHasActiveFilter()) {
    const first = igFilteredItemsInMonth(state.instaMonth)[0];
    if (first) state.igDay = first.date;
  }
  renderInsta();
}

/* ---------- 이벤트 ---------- */

function handleWriteError(err, fallbackMessage) {
  if (err && err.kind === 'locked') {
    showLockScreen('');
    return false;
  }
  if (err && err.kind === 'auth') {
    toast((err && err.message) || '로그인이 필요해요.');
    return false;
  }
  if (err && err.kind === 'permission') {
    toast('권한이 없어 저장하지 못했어요. Firebase 규칙을 확인해 주세요.');
    return false;
  }
  if (err && err.kind === 'timeout') {
    toast((err && err.message) || '응답이 없어 요청을 멈췄어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
    return false;
  }
  if (err && err.kind === 'network') {
    toast('연결이 끊겼어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
    return false;
  }
  toast(fallbackMessage);
  return false;
}

function bindEvents() {
  // 배경 스킨 전환
  const skinList = $('#skinList');
  if (skinList) {
    skinList.addEventListener('click', (event) => {
      const btn = event.target.closest('.skinchip');
      if (!btn) return;
      applySkin(btn.dataset.skinChip, { announce: true });
    });
  }

  // 오늘의 현황 칩(진행 중 · 완료 · 대화) → 내역 펼치기 / 채팅방 이동
  const summaryChips = $('.summary__chips');
  if (summaryChips) {
    summaryChips.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-stat-jump]');
      if (!btn) return;
      jumpToStat(btn.dataset.statJump);
    });
  }

  // 현황 내역 패널: 항목 누르면 보드 상세로, ✕는 접기
  const statPanel = $('#statPanel');
  if (statPanel) {
    statPanel.addEventListener('click', (event) => {
      if (event.target.closest('#statPanelClose')) {
        const opened = statPanelKind;
        setStatPanel(null);
        const chip = opened ? $(`[data-stat-jump="${opened}"]`) : null;
        if (chip) chip.focus();
        return;
      }
      const item = event.target.closest('[data-todo-jump]');
      if (!item) return;
      openTodoFromPanel(item.dataset.todoJump);
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !statPanelKind) return;
    const opened = statPanelKind;
    setStatPanel(null);
    const chip = $(`[data-stat-jump="${opened}"]`);
    if (chip) chip.focus();
  });

  // 할일 카테고리 필터
  const todoFilters = $('#todoFilters');
  if (todoFilters) {
    todoFilters.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-filter]');
      if (!btn) return;
      setTodoFilter(btn.dataset.filter);
    });
  }

  // 탭 클릭
  for (const btn of $$('.tab')) {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  }

  // 탭 키보드 이동
  const tablist = $('.tabs');
  if (tablist) {
    tablist.addEventListener('keydown', (event) => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      const current = TAB_NAMES.indexOf(state.activeTab);
      let next = current;
      if (event.key === 'ArrowLeft') next = (current - 1 + TAB_NAMES.length) % TAB_NAMES.length;
      if (event.key === 'ArrowRight') next = (current + 1) % TAB_NAMES.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = TAB_NAMES.length - 1;
      event.preventDefault();
      setActiveTab(TAB_NAMES[next], { focus: true });
    });
  }

  // "연동 설정" 등 이동 버튼
  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-goto]');
    if (!target) return;
    setActiveTab(target.dataset.goto);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  window.addEventListener('hashchange', () => setActiveTab(initialTabFromHash(), { updateHash: false }));

  // 로그인(이메일/비밀번호) 폼 — Firebase Auth REST로 로그인하고 토큰은 이 브라우저 localStorage에만 저장한다.
  const loginForm = $('#loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const emailInput = $('#loginEmail');
      const pwInput = $('#loginPassword');
      const msg = $('#loginMsg');
      const btn = $('#loginBtn');
      const email = emailInput ? emailInput.value.trim() : '';
      const password = pwInput ? pwInput.value : '';

      const fail = (text) => {
        if (msg) {
          msg.textContent = text;
          msg.className = 'field-msg is-error';
        }
      };

      if (!email) { fail('이메일을 입력해 주세요.'); if (emailInput) emailInput.focus(); return; }
      if (!password) { fail('비밀번호를 입력해 주세요.'); if (pwInput) pwInput.focus(); return; }
      if (!state.apiKey) { fail('Firebase Web API Key가 저장되어 있지 않아요. 아래 "이 브라우저의 연결 설정 지우기"로 초기화한 뒤 연동 설정에서 DB 주소와 Web API Key를 다시 넣어 주세요.'); return; }

      if (msg) { msg.textContent = ''; msg.className = 'field-msg'; }
      if (btn) { btn.disabled = true; btn.textContent = '로그인 중…'; }

      try {
        await authClient.signIn(email, password);
        // 이메일은 다음 로그인 편의를 위해 이 브라우저 localStorage에만 기억한다(비밀번호는 저장하지 않음).
        storageSet(STORAGE_KEY_LOGIN_EMAIL, email);
        if (pwInput) { pwInput.value = ''; pwInput.type = 'password'; }
        const toggle = $('#loginPwToggle');
        if (toggle) { toggle.textContent = '보기'; toggle.setAttribute('aria-pressed', 'false'); }
        beginSession();
        toast('로그인했어요. 스튜디오를 열었습니다.');
      } catch (err) {
        fail((err && err.message) || '로그인하지 못했어요. 이메일과 비밀번호를 확인해 주세요.');
        if (pwInput) { pwInput.value = ''; pwInput.focus(); }
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '로그인'; }
      }
    });
  }

  const loginPwToggle = $('#loginPwToggle');
  if (loginPwToggle) {
    loginPwToggle.addEventListener('click', () => {
      const input = $('#loginPassword');
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      loginPwToggle.textContent = show ? '숨기기' : '보기';
      loginPwToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  }

  const lockResetBtn = $('#lockResetBtn');
  if (lockResetBtn) {
    lockResetBtn.addEventListener('click', () => {
      if (!confirm('이 브라우저에 저장된 Firebase 설정(주소·Web API Key)과 로그인 정보를 지우고 데모 모드로 돌아갈까요?')) return;
      storageRemove(STORAGE_KEY_DB);
      storageRemove(STORAGE_KEY_API);
      authClient.clear();
      state.fbUrl = '';
      state.apiKey = '';
      const urlInput = $('#fbUrlInput');
      if (urlInput) urlInput.value = '';
      const keyInput = $('#fbKeyInput');
      if (keyInput) keyInput.value = '';
      updateModeUi();
      enterDemoMode();
      toast('저장된 연결 설정과 로그인 정보를 지웠어요. 데모 모드로 돌아갑니다.');
    });
  }

  for (const id of ['lockBtn', 'lockNowBtn']) {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', doLogout);
  }

  // 채팅 전송
  const chatForm = $('#chatForm');
  if (chatForm) {
    chatForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      // 전송 중에는 같은 폼의 재제출(연타·Enter 연타)을 조용히 무시한다.
      if (isSendingChat) return;
      if (!canWrite()) return;
      const input = $('#chatInput');
      const senderEl = $('#chatSender');
      const sendBtn = $('#chatSend');
      const text = input.value.trim();
      if (!text) {
        input.focus();
        return;
      }
      const sender = Object.prototype.hasOwnProperty.call(PEOPLE, senderEl.value) ? senderEl.value : 'kelly';

      isSendingChat = true;
      if (sendBtn) {
        if (sendBtn.dataset.idleLabel === undefined) sendBtn.dataset.idleLabel = sendBtn.textContent || '보내기';
        sendBtn.disabled = true;
        sendBtn.textContent = '전송 중...';
        sendBtn.setAttribute('aria-busy', 'true');
      }

      let sent = false;
      try {
        await dbFetch(`${DB_ROOT}/messages`, {
          method: 'POST',
          body: { sender, text: text.slice(0, 500), ts: Date.now() },
        });
        sent = true;
        // 성공하면 입력창을 바로 비워 '보내졌다'는 것이 눈에 보이게 한다.
        // 전송 중에 사용자가 새로 입력한 내용은 지우지 않는다.
        if (input.value.trim() === text) input.value = '';
        input.focus();
        refreshNow('messages'); // 전송 성공 직후 메시지 목록을 즉시 1회 재조회
      } catch (err) {
        handleWriteError(err, '메시지를 보내지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
      } finally {
        // 실패했으면 보내려던 내용을 되돌려 두어 바로 다시 보낼 수 있게 한다.
        if (!sent && input && !input.value.trim()) input.value = text;
        isSendingChat = false;
        if (sendBtn) {
          sendBtn.textContent = sendBtn.dataset.idleLabel || '보내기';
          sendBtn.disabled = !canWriteNow();
          sendBtn.removeAttribute('aria-busy');
        }
      }
    });
  }

  // 🤖 클로드 탭: 클로드에게 보낼 메시지 전송 — /studio/claude_logs에 "전달 대기(pending)"로 저장한다.
  const claudeForm = $('#claudeForm');
  if (claudeForm) {
    claudeForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      // 전송 중에는 같은 폼의 재제출(연타·Enter 연타)을 조용히 무시한다.
      if (isSendingClaude) return;
      if (!canWrite()) return;
      const input = $('#claudeInput');
      const sendBtn = $('#claudeSend');
      const text = input.value.trim();
      if (!text) {
        input.focus();
        return;
      }

      isSendingClaude = true;
      if (sendBtn) {
        if (sendBtn.dataset.idleLabel === undefined) sendBtn.dataset.idleLabel = sendBtn.textContent || '보내기';
        sendBtn.disabled = true;
        sendBtn.textContent = '전송 중...';
        sendBtn.setAttribute('aria-busy', 'true');
      }

      let sent = false;
      try {
        await dbFetch(`${DB_ROOT}/claude_logs`, {
          method: 'POST',
          body: {
            sender: 'kelly',
            author: 'Kelly',
            role: 'Owner',
            text: text.slice(0, 500),
            status: 'pending',
            ts: Date.now(),
          },
        });
        sent = true;
        if (input.value.trim() === text) input.value = '';
        input.focus();
        toast('클로드에게 보낼 메시지를 저장했어요. (전달 대기)');
        refreshNow('claude'); // 전송 성공 직후 클로드 대화 목록을 즉시 1회 재조회
      } catch (err) {
        handleWriteError(err, '메시지를 보내지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
      } finally {
        // 실패했으면 보내려던 내용을 되돌려 두어 바로 다시 보낼 수 있게 한다.
        if (!sent && input && !input.value.trim()) input.value = text;
        isSendingClaude = false;
        if (sendBtn) {
          sendBtn.textContent = sendBtn.dataset.idleLabel || '보내기';
          sendBtn.disabled = !canWriteNow();
          sendBtn.removeAttribute('aria-busy');
        }
      }
    });
  }

  // 📦 지난 대화 보기 — 클릭했을 때만 보관함을 REST로 읽어 위에 펼친다.
  const archiveToggleBtn = $('#archiveToggleBtn');
  if (archiveToggleBtn) archiveToggleBtn.addEventListener('click', toggleArchive);

  // 📦 보관함 목록: 제목을 누르면 그 항목만 펼치고, 전체 펼치기/접기 토글도 처리한다.
  const chatListEl = $('#chatList');
  if (chatListEl) {
    chatListEl.addEventListener('click', (event) => {
      if (event.target.closest('[data-archive-toggle-all]')) { toggleAllArchiveItems(); return; }
      const head = event.target.closest('[data-archive-toggle]');
      if (head) toggleArchiveItemDL(head);
    });
  }

  // 오류 배너의 '다시 연결'
  const errorRetryBtn = $('#errorRetryBtn');
  if (errorRetryBtn) errorRetryBtn.addEventListener('click', retryConnect);

  // 모바일 백그라운드 복귀·네트워크 복구 처리(v24):
  // hidden이면 폴링 타이머를 완전히 멈추고, visible·focus·online 복귀이면 즉시 1회 최신화한다.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      pausePolling();
      return;
    }
    if (document.visibilityState === 'visible') {
      resumePolling();
      handleResume(false);
    }
  });
  window.addEventListener('focus', () => handleResume(false));
  window.addEventListener('online', () => handleResume(true)); // 네트워크 전환 직후에는 전체를 새로 조회한다
  window.addEventListener('pageshow', (event) => { if (event.persisted) handleResume(true); });

  // 할일 추가
  const todoForm = $('#todoForm');
  if (todoForm) {
    todoForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!canWrite()) return;
      const titleEl = $('#todoTitle');
      const title = titleEl.value.trim();
      if (!title) {
        toast('할일 제목을 입력해 주세요.');
        titleEl.focus();
        return;
      }
      const assigneeEl = $('#todoAssignee');
      const assignee = Object.prototype.hasOwnProperty.call(PEOPLE, assigneeEl.value) ? assigneeEl.value : 'kelly';
      const categoryEl = $('#todoCategory');
      const category = normalizeCategory(categoryEl ? categoryEl.value : '', title);
      const detailEl = $('#todoDetail');
      const detail = detailEl ? detailEl.value.trim() : '';
      const body = { title: title.slice(0, 80), assignee, status: 'todo', createdAt: Date.now(), category };
      if (detail) body.detail = detail.slice(0, 1000);
      try {
        await dbFetch(`${DB_ROOT}/todos`, {
          method: 'POST',
          body,
        });
        titleEl.value = '';
        if (detailEl) detailEl.value = '';
        if (state.todoFilter !== FILTER_ALL && state.todoFilter !== category) {
          state.todoFilter = category;
          renderTodo();
        }
        titleEl.focus();
        refreshNow('todos'); // 할일 쓰기 성공 직후 해당 목록을 즉시 1회 재조회
      } catch (err) {
        handleWriteError(err, '할일을 추가하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
      }
    });
  }

  // 할일 상태 변경 · 삭제
  const board = $('#todoBoard');
  if (board) {
    board.addEventListener('click', async (event) => {
      if (event.target.closest('[data-todo-filter-reset]')) {
        setTodoFilter(FILTER_ALL);
        return;
      }
      const btn = event.target.closest('button[data-action]');
      if (btn) {
        if (!canWrite()) return;
        const action = btn.dataset.action;
        const id = btn.dataset.id;
        if (!id) return;
        try {
          if (action === 'delete') {
            if (!confirm('이 할일을 삭제할까요?')) return;
            await dbFetch(`${DB_ROOT}/todos/${encodeURIComponent(id)}`, { method: 'DELETE' });
            expandedTodoIds.delete(id);
          } else if (COLUMNS.some((c) => c.id === action)) {
            await dbFetch(`${DB_ROOT}/todos/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: action } });
          }
        } catch (err) {
          handleWriteError(err, '할일을 변경하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
        }
        refreshNow('todos'); // 할일 쓰기 직후 해당 목록을 즉시 1회 재조회
        return;
      }

      // 카드 본문·토글 버튼 → 세부내역 펼치기/접기 (링크·상세 내용·상태 버튼 클릭은 제외)
      const card = event.target.closest('.todo');
      if (!card || !card.classList.contains('todo--has-detail')) return;
      if (event.target.closest('a')) return;
      if (event.target.closest('.todo__detail')) return;
      if (event.target.closest('.todo__actions')) return;
      if (event.target.closest('button') && !event.target.closest('.todo__toggle')) return;
      if (window.getSelection && String(window.getSelection())) return;
      const toggleBtn = $('.todo__toggle', card);
      const isOpen = toggleBtn && toggleBtn.getAttribute('aria-expanded') === 'true';
      setTodoExpanded(card, !isOpen);
    });
  }

  // Firebase 설정 저장 (DB 주소 + Web API Key)
  const fbForm = $('#fbForm');
  if (fbForm) {
    fbForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const urlInput = $('#fbUrlInput');
      const urlMsg = $('#fbUrlMsg');
      const keyInput = $('#fbKeyInput');
      const keyMsg = $('#fbKeyMsg');

      const urlResult = normalizeDbUrl(urlInput.value);
      if (!urlResult.ok) {
        if (urlMsg) { urlMsg.textContent = urlResult.error; urlMsg.className = 'field-msg is-error'; }
        urlInput.focus();
        return;
      }
      if (urlMsg) { urlMsg.textContent = ''; urlMsg.className = 'field-msg'; }

      const rawKey = keyInput ? keyInput.value.trim() : '';
      const keyResult = rawKey ? normalizeApiKey(rawKey) : { ok: true, value: state.apiKey };
      if (!keyResult.ok) {
        if (keyMsg) { keyMsg.textContent = keyResult.error; keyMsg.className = 'field-msg is-error'; }
        if (keyInput) keyInput.focus();
        return;
      }
      if (keyMsg) { keyMsg.textContent = ''; keyMsg.className = 'field-msg'; }

      const changed = urlResult.url !== state.fbUrl || keyResult.value !== state.apiKey;

      if (!storageSet(STORAGE_KEY_DB, urlResult.url)) {
        toast('브라우저 저장소를 쓸 수 없어 이번 방문에만 연결할게요.');
      }
      if (keyResult.value && !storageSet(STORAGE_KEY_API, keyResult.value)) {
        toast('브라우저 저장소를 쓸 수 없어 이번 방문에만 로그인 설정을 쓸게요.');
      }
      state.fbUrl = urlResult.url;
      state.apiKey = keyResult.value;
      urlInput.value = state.fbUrl;
      if (keyInput) {
        keyInput.value = '';
        keyInput.type = 'password';
        const toggle = $('#fbKeyToggle');
        if (toggle) { toggle.textContent = '보기'; toggle.setAttribute('aria-pressed', 'false'); }
      }
      updateApiKeyUi();

      const complete = !!(state.fbUrl && state.apiKey);
      if (!complete) {
        if (state.mode !== 'locked') enterSetupMode(state.apiKey ? 'db' : 'key');
        return;
      }
      if (state.mode === 'locked') return; // 로그인 화면에서 저장한 경우에는 로그인만 기다린다
      if (state.mode === 'connected' && authClient.idToken) {
        connectRealtime();
        toast(changed ? 'Firebase 설정을 저장하고 연결을 새로 맺었어요.' : '설정을 다시 저장하고 연결을 새로 맺었어요.');
      } else if (authClient.hasSession()) {
        beginSession();
        toast('Firebase 설정을 저장했어요. 실시간으로 연결합니다.');
      } else {
        showLockScreen('');
      }
    });
  }

  const fbKeyToggle = $('#fbKeyToggle');
  if (fbKeyToggle) {
    fbKeyToggle.addEventListener('click', () => {
      const input = $('#fbKeyInput');
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      fbKeyToggle.textContent = show ? '숨기기' : '보기';
      fbKeyToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  }

  const fbKeyInput = $('#fbKeyInput');
  if (fbKeyInput) {
    fbKeyInput.addEventListener('input', () => {
      const msg = $('#fbKeyMsg');
      if (msg && msg.classList.contains('is-error')) {
        msg.textContent = '';
        msg.className = 'field-msg field-msg--muted';
      }
    });
  }

  const fbUrlInput = $('#fbUrlInput');
  if (fbUrlInput) {
    fbUrlInput.addEventListener('input', () => {
      const msg = $('#fbUrlMsg');
      if (msg && msg.classList.contains('is-error')) {
        msg.textContent = '';
        msg.classList.remove('is-error');
      }
    });
  }

  const fbDisconnectBtn = $('#fbDisconnectBtn');
  if (fbDisconnectBtn) {
    fbDisconnectBtn.addEventListener('click', () => {
      if (!confirm('저장된 Firebase 주소와 Web API Key를 지우고 데모 모드로 돌아갈까요?')) return;
      storageRemove(STORAGE_KEY_DB);
      storageRemove(STORAGE_KEY_API);
      authClient.clear();
      state.fbUrl = '';
      state.apiKey = '';
      const urlInput = $('#fbUrlInput');
      if (urlInput) urlInput.value = '';
      const keyInput = $('#fbKeyInput');
      if (keyInput) keyInput.value = '';
      updateApiKeyUi();
      enterDemoMode();
      toast('연결을 해제했어요. 데모 모드로 돌아갑니다.');
    });
  }

  // Claude API 키 (localStorage 전용, 서버 전송 없음)
  const claudeKeyForm = $('#claudeKeyForm');
  if (claudeKeyForm) {
    claudeKeyForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('#claudeKeyInput');
      const msg = $('#claudeKeyMsg');
      const value = input.value.trim();
      if (!value) {
        if (msg) {
          msg.textContent = '저장할 키를 입력해 주세요.';
          msg.className = 'field-msg is-error';
        }
        input.focus();
        return;
      }
      if (!storageSet(STORAGE_KEY_CLAUDE, value)) {
        if (msg) {
          msg.textContent = '브라우저 저장소를 사용할 수 없어 키를 저장하지 못했어요.';
          msg.className = 'field-msg is-error';
        }
        return;
      }
      input.value = '';
      input.type = 'password';
      const toggle = $('#claudeKeyToggle');
      if (toggle) {
        toggle.textContent = '보기';
        toggle.setAttribute('aria-pressed', 'false');
      }
      updateClaudeKeyUi();
      toast('Claude API 키를 이 브라우저에만 저장했어요. 서버로 보내지 않습니다.');
    });
  }

  const claudeKeyToggle = $('#claudeKeyToggle');
  if (claudeKeyToggle) {
    claudeKeyToggle.addEventListener('click', () => {
      const input = $('#claudeKeyInput');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      claudeKeyToggle.textContent = show ? '숨기기' : '보기';
      claudeKeyToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  }

  const claudeKeyDeleteBtn = $('#claudeKeyDeleteBtn');
  if (claudeKeyDeleteBtn) {
    claudeKeyDeleteBtn.addEventListener('click', () => {
      if (!confirm('저장된 Claude API 키를 이 브라우저에서 삭제할까요?')) return;
      storageRemove(STORAGE_KEY_CLAUDE);
      updateClaudeKeyUi();
      toast('저장된 Claude API 키를 삭제했어요.');
    });
  }

  const claudeKeyInput = $('#claudeKeyInput');
  if (claudeKeyInput) {
    claudeKeyInput.addEventListener('input', () => {
      const msg = $('#claudeKeyMsg');
      if (msg && msg.classList.contains('is-error')) {
        updateClaudeKeyUi();
      }
    });
  }

  // 규칙 복사
  const copyRulesBtn = $('#copyRulesBtn');
  if (copyRulesBtn) {
    copyRulesBtn.addEventListener('click', async () => {
      const code = $('#rulesCode');
      const text = code ? code.textContent : '';
      try {
        await copyText(text);
        toast('데이터베이스 규칙을 복사했어요.');
      } catch (_err) {
        toast('복사하지 못했어요. 코드를 길게 눌러 직접 복사해 주세요.');
      }
    });
  }

  // 📅 인스타 달력: 월 이동 · 축 필터 · 칩/날짜 클릭 · 상세 · 수정 · 의견 (이벤트 위임)
  const instaPanel = $('#panel-insta');
  if (instaPanel) {
    instaPanel.addEventListener('click', (event) => {
      if (event.target.closest('#igPrev')) { shiftIgMonth(-1); return; }
      if (event.target.closest('#igNext')) { shiftIgMonth(1); return; }
      if (event.target.closest('#igToday')) {
        state.instaMonth = igMonthKeyOf(new Date());
        openIgDay(igTodayKey());
        return;
      }
      const axisBtn = event.target.closest('[data-ig-axis]');
      if (axisBtn) {
        state.instaAxis = axisBtn.dataset.igAxis || FILTER_ALL;
        applyIgFilterChange();
        return;
      }
      const statusBtn = event.target.closest('[data-ig-status]');
      if (statusBtn) {
        state.instaStatus = statusBtn.dataset.igStatus || FILTER_ALL;
        applyIgFilterChange();
        return;
      }
      if (event.target.closest('#igFilterReset')) {
        state.instaAxis = FILTER_ALL;
        state.instaStatus = FILTER_ALL;
        applyIgFilterChange();
        return;
      }
      if (event.target.closest('#igShowFiltered')) {
        showIgFilteredView();
        return;
      }
      const monthJumpBtn = event.target.closest('[data-ig-month-jump]');
      if (monthJumpBtn) {
        jumpIgFilteredMonth(monthJumpBtn.dataset.igMonthJump);
        return;
      }
      const shiftBtn = event.target.closest('[data-ig-date-shift]');
      if (shiftBtn) {
        const days = Number(shiftBtn.dataset.igDateShift || 0);
        const input = $('#igEditDate');
        if (input && days) {
          const base = igParseDateKey(input.value) || new Date();
          const moved = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
          input.value = `${moved.getFullYear()}-${igPad2(moved.getMonth() + 1)}-${igPad2(moved.getDate())}`;
          toast(`${igDateLabel(input.value)}로 날짜를 옮겼어요. 저장을 눌러 반영해 주세요.`);
        }
        return;
      }
      if (event.target.closest('#igMonthListToggle')) {
        state.igShowMonthList = !state.igShowMonthList;
        renderInsta();
        return;
      }
      if (event.target.closest('[data-ig-add]')) { startIgAdd(); return; }
      if (event.target.closest('#igAddCancel')) { cancelIgAdd(); return; }
      if (event.target.closest('#igDetailBack')) { closeIgDetail(); return; }
      if (event.target.closest('#igMoveDateBtn')) { startIgMoveDate(); return; }
      if (event.target.closest('#igEditBtn')) { startIgEdit(); return; }
      if (event.target.closest('#igEditCancel')) { cancelIgEdit(); return; }

      const idTarget = event.target.closest('[data-ig-id]');
      if (idTarget) { openIgItem(idTarget.dataset.igId); return; }
      const dayTarget = event.target.closest('[data-ig-day]');
      if (dayTarget) { openIgDay(dayTarget.dataset.igDay); return; }

      if (event.target.closest('#igConflictReload')) {
        if (!igPendingSave || !igEditCtx) return;
        const latestNorm = igPendingSave.latestNorm;
        if (!latestNorm) return;
        fillIgEditForm(latestNorm);
        igEditCtx.expectedUpdatedAt = latestNorm.updatedAt;
        igPendingSave = null;
        const box = $('#igEditConflict');
        if (box) { box.hidden = true; box.replaceChildren(); }
        const warn = $('#igEditLiveWarn');
        if (warn) warn.hidden = true;
        const msg = $('#igEditMsg');
        if (msg) { msg.textContent = '최신 내용을 불러왔어요. 다시 확인하고 저장해 주세요.'; msg.className = 'field-msg field-msg--muted'; }
        toast('최신 내용을 불러왔어요.');
        return;
      }
      if (event.target.closest('#igConflictOverwrite')) {
        if (!igPendingSave || !igEditCtx) return;
        const pending = igPendingSave;
        const btn = event.target.closest('#igConflictOverwrite');
        if (btn) { btn.disabled = true; btn.textContent = '저장 중…'; }
        const diff = pending.latestNorm ? summarizeIgChanges(pending.latestNorm, pending.next) : '';
        saveIgEdit(pending.id, pending.next, pending.author, pending.reason, diff || '충돌 확인 후 저장', true)
          .catch((err) => {
            handleWriteError(err, '수정 내용을 저장하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
            if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = '충돌 표시하고 내 수정 저장'; }
          });
        return;
      }
    });

    instaPanel.addEventListener('submit', (event) => {
      if (event.target && event.target.id === 'igEditForm') {
        event.preventDefault();
        submitIgEdit();
        return;
      }
      if (event.target && event.target.id === 'igAddForm') {
        event.preventDefault();
        submitIgAdd();
        return;
      }
      if (event.target && event.target.id === 'igCommentForm') {
        event.preventDefault();
        submitIgComment();
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!state.igDay) return;
      if (state.igEditing) return;
      if (state.igAdding) { cancelIgAdd(); return; }
      if (!state.igSelectedId) return;
      closeIgDetail();
    });
  }
}

/** canWrite()의 조용한 판: 토스트·탭 이동 없이 지금 보낼 수 있는 상태인지만 본다. */
function canWriteNow() {
  if (state.mode !== 'connected') return false;
  if (state.conn === 'error' && conn.permError) return false;
  return true;
}

function canWrite() {
  if (state.mode === 'locked') {
    toast('로그인해야 채팅과 할일을 쓸 수 있어요.');
    return false;
  }
  if (state.mode !== 'connected') {
    toast('먼저 연동 설정에서 Firebase를 연결해 주세요.');
    setActiveTab('settings');
    return false;
  }
  if (state.conn === 'error' && conn.permError) {
    toast(conn.permError);
    return false;
  }
  return true;
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('copy failed');
}

/* ---------- 시작 ---------- */

// `?db=...&key=...` 쿼리로 Firebase 설정(DB 주소·Web API Key)을 전달받으면 localStorage에 저장하고
// 주소창에서 쿼리를 지운다. (공개 저장소 코드에는 DB 주소·API 키를 쓰지 않는다.)
function takeConfigFromQuery() {
  const out = { db: '', key: '', dbError: '', keyError: '' };
  let params;
  try {
    params = new URLSearchParams(location.search);
  } catch (_err) {
    return out;
  }
  if (!params.has('db') && !params.has('key')) return out;

  const rawDb = params.get('db') || '';
  const rawKey = params.get('key') || '';
  params.delete('db');
  params.delete('key');
  const query = params.toString();
  const clean = `${location.pathname}${query ? `?${query}` : ''}${location.hash || ''}`;
  try { history.replaceState(null, '', clean); } catch (_err) { /* ignore */ }

  if (rawDb) {
    const checked = normalizeDbUrl(rawDb);
    if (checked.ok) out.db = checked.url;
    else out.dbError = checked.error;
  }
  if (rawKey) {
    const checked = normalizeApiKey(rawKey);
    if (checked.ok) out.key = checked.value;
    else out.keyError = checked.error;
  }
  return out;
}

function applyAppVersion() {
  const badge = $('#appVersionBadge');
  if (!badge) return;
  badge.textContent = APP_VERSION;
  badge.title = `현재 버전 ${APP_VERSION}`;
}

async function init() {
  applyAppVersion();

  const todayLabel = $('#todayLabel');
  if (todayLabel) todayLabel.textContent = dayFmt.format(new Date());

  applySkin(initialSkin(), { save: false });

  bindEvents();

  const fromQuery = takeConfigFromQuery();
  let storedUrl = storageGet(STORAGE_KEY_DB) || '';
  let storedKey = storageGet(STORAGE_KEY_API) || '';

  if (fromQuery.db) {
    storedUrl = fromQuery.db;
    storageSet(STORAGE_KEY_DB, fromQuery.db);
  }
  if (fromQuery.key) {
    storedKey = fromQuery.key;
    storageSet(STORAGE_KEY_API, fromQuery.key);
  }

  const checkedUrl = storedUrl ? normalizeDbUrl(storedUrl) : { ok: false, error: '' };
  if (checkedUrl.ok) state.fbUrl = checkedUrl.url;
  else if (storedUrl) storageRemove(STORAGE_KEY_DB);

  const checkedKey = storedKey ? normalizeApiKey(storedKey) : { ok: false, error: '' };
  if (checkedKey.ok) state.apiKey = checkedKey.value;
  else if (storedKey) storageRemove(STORAGE_KEY_API);

  const urlInput = $('#fbUrlInput');
  if (urlInput) urlInput.value = state.fbUrl;
  updateApiKeyUi();

  setActiveTab(initialTabFromHash(), { updateHash: false });

  if (fromQuery.dbError && $('#fbUrlMsg')) {
    const msg = $('#fbUrlMsg');
    msg.textContent = fromQuery.dbError;
    msg.className = 'field-msg is-error';
  }
  if (fromQuery.keyError && $('#fbKeyMsg')) {
    const msg = $('#fbKeyMsg');
    msg.textContent = fromQuery.keyError;
    msg.className = 'field-msg is-error';
  }

  updateClaudeKeyUi();

  // 저장된 로그인 세션(localStorage)을 먼저 읽는다. 없으면 로그인 화면, 만료됐으면 refresh_token으로 갱신한다.
  authClient.load();

  if (state.fbUrl && state.apiKey) {
    if (!authClient.hasSession()) {
      showLockScreen('');
    } else if (authClient.tokenFresh()) {
      beginSession();
    } else {
      const ok = await refreshAuth(true);
      if (ok) {
        beginSession();
      } else if (authClient.lastRefreshFail === 'auth' || authClient.lastRefreshFail === 'config') {
        authClient.clear();
        showLockScreen('로그인이 만료됐어요. 다시 로그인해 주세요.');
      } else {
        // 네트워크 문제라면 일단 열고, 요청이 되면 그때 다시 연결한다(401이면 갱신 또는 로그인 화면).
        beginSession();
      }
    }
  } else if (state.fbUrl || state.apiKey) {
    enterSetupMode(state.apiKey ? 'db' : 'key');
  } else {
    enterDemoMode();
  }

  registerServiceWorker();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

init();
