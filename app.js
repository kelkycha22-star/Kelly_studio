/* Kelly 스튜디오 — app.js
 *
 * - 정적 페이지(GitHub Pages) 하나로 동작한다. 빌드·외부 SDK 없음.
 * - Firebase Realtime Database 주소·Claude API 키는
 *   이 브라우저의 localStorage에만 저장된다. 저장소 코드나 서버로 보내지 않는다.
 * - 페이지는 간단한 **패스코드 1개 잠금 화면**을 거쳐야 열린다. 패스코드는 원문이
 *   아니라 SHA-256 해시로만 비교한다(Web Crypto API, 없으면 순수 JS fallback).
 * - Firebase DB(`/studio`)는 루시아 연동 때문에 공개 읽기·쓰기로 열려 있어
 *   Firebase Auth 토큰은 쓰지 않는다.
 * - 데이터: Realtime Database REST + SSE 스트림.
 */

const STORAGE_KEY_DB = 'kellyStudio.firebaseUrl';
const STORAGE_KEY_CLAUDE = 'kellyStudio.claudeKey';
const STORAGE_KEY_UNLOCKED = 'kellyStudio.unlockedHash';
const STORAGE_KEY_SKIN = 'kellyStudio.skin';

// 패스코드 잠금: SHA-256(LOCK_SALT + 입력값) == PASSCODE_HASH 이면 해제
const LOCK_SALT = 'kelly-studio-lock-2026';
const PASSCODE_HASH = '6430de492fbf7a18bf4c5945587f58e35c9d8286e99aef3de16df922943f5afe';

const DB_ROOT = 'studio';
const CONNECT_TIMEOUT_MS = 12000;


/* ---------- 사람들 ---------- */

const PEOPLE = {
  kelly: { id: 'kelly', name: 'Kelly', role: '나', short: 'K', symbol: '✨', color: '#a493e6', color2: '#7561c9', dot: '#8a78d6' },
  bibi:  { id: 'bibi',  name: 'bibi',  role: '피클',  short: 'b', symbol: '💎', color: '#a493e6', color2: '#7a66cc', dot: '#8a78d6' },
  claude:{ id: 'claude',name: '클로드', role: 'Claude', short: 'C', symbol: '🧡', color: '#e3a781', color2: '#c4784f', dot: '#cf8659' },
  lucia: { id: 'lucia', name: '루시아', role: '뮤즈',  short: 'L', symbol: '💜', color: '#8db9ef', color2: '#4f86cf', dot: '#5c8fd6' },
  gemini:{ id: 'gemini',name: '제미나이', role: 'Gemini', short: 'G', symbol: '🔷', color: '#6cb6ea', color2: '#3b82f6', dot: '#4f9fe0' },
};

const MEMBERS = {
  bibi:   { name: 'bibi',   roleTag: '피클',   fullRole: '개인 비서 · 실행 담당', demoStatus: 'working', demoNote: '오늘 할 일을 정리하고 있어요' },
  claude: { name: '클로드', roleTag: 'Claude', fullRole: '기획 · 글 다듬기',     demoStatus: 'working', demoNote: '기획안 초안을 다듬고 있어요' },
  lucia:  { name: '루시아', roleTag: '뮤즈',   fullRole: '콘텐츠 · 인스타 분석', demoStatus: 'online',  demoNote: '콘텐츠 아이디어를 메모 중이에요' },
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

const EMPTY_ICONS = {
  chat: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-8 8H7l-4 3V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z"/><path d="M8 11h8M8 15h5"/></svg>',
  board: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="13" rx="1.5"/></svg>',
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
  activeTab: 'chat',
  conn: 'demo',
  connMessage: '',
  skin: 'lavender',
  todoFilter: FILTER_ALL,
};

let messages = [];
let todos = [];
let memberData = {};
let loaded = { messages: false, todos: false, members: false };

// 채팅 전송이 끝나기 전에 같은 폼이 다시 제출되는 것을 막는 가드(중복 전송 방지).
let isSendingChat = false;

const rt = {
  gen: 0,
  streams: [],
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
  };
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

function emptyState({ title, desc, icon, loading }) {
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

function renderChat() {
  const list = $('#chatList');
  const scroller = $('#chatScroll');
  if (!list || !scroller) return;

  const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
  const firstRender = !list.dataset.rendered;

  list.replaceChildren();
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
    list.appendChild(frag);
  }

  list.dataset.rendered = '1';
  renderSummary();
  if (firstRender || nearBottom) {
    requestAnimationFrame(scrollChatToBottom);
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
      }));
    } else {
      placeholder.appendChild(emptyState({ title: '할일을 불러오는 중…', desc: '잠시만 기다려 주세요.', loading: true }));
    }
    board.appendChild(placeholder);
    return;
  }

  const visible = todos.filter((t) => state.todoFilter === FILTER_ALL || t.category === state.todoFilter);

  const frag = document.createDocumentFragment();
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
  if (status === 'error') {
    if (!loaded.messages) renderChat();
    if (!loaded.todos) renderTodo();
  }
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
  if (!conn.everConnected) {
    if (conn.timedOut) {
      applyConn('error', 'Firebase에 연결하지 못했어요. 주소와 인터넷 연결, Firebase 규칙을 확인해 주세요.');
    } else {
      applyConn('connecting');
    }
    return;
  }
  applyConn('reconnecting');
}

/* ---------- 패스코드 잠금 (SHA-256) ---------- */

function bytesToHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** crypto.subtle을 쓸 수 없는 환경(HTTP 로컬 테스트 등)용 순수 JS SHA-256 */
function sha256HexFallback(text) {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const data = new Uint8Array(paddedLen);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(paddedLen - 4, bitLen >>> 0);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = H[0]; let b = H[1]; let c = H[2]; let d = H[3];
    let e = H[4]; let f = H[5]; let g = H[6]; let h = H[7];
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map((v) => v.toString(16).padStart(8, '0')).join('');
}

async function sha256Hex(text) {
  try {
    if (globalThis.crypto && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const data = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return bytesToHex(new Uint8Array(digest));
    }
  } catch (_err) { /* fallback below */ }
  return sha256HexFallback(text);
}

/** 입력한 패스코드가 PASSCODE_HASH와 같은지 비교한다(원문은 어디에도 저장하지 않음). */
async function verifyPasscode(input) {
  const value = String(input == null ? '' : input);
  if (!value) return false;
  const digest = await sha256Hex(`${LOCK_SALT}${value}`);
  if (digest.length !== PASSCODE_HASH.length) return false;
  let diff = 0;
  for (let i = 0; i < digest.length; i += 1) diff |= digest.charCodeAt(i) ^ PASSCODE_HASH.charCodeAt(i);
  return diff === 0;
}

function isUnlocked() {
  return storageGet(STORAGE_KEY_UNLOCKED) === PASSCODE_HASH;
}

/* ---------- Realtime Database REST ---------- */

class DbError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'DbError';
    this.kind = kind; // 'locked' | 'permission' | 'network' | 'other'
  }
}

function dbBase() {
  return state.fbUrl;
}

function dbUrl(path) {
  const clean = String(path || '').replace(/^\/+/, '');
  return `${dbBase()}${clean ? `${clean}.json` : '.json'}`;
}

// Firebase Auth 토큰 없이 공개 REST 요청을 보낸다(루시아 연동 때문에 /studio는 공개 규칙).
async function dbFetch(path, options = {}) {
  if (state.mode === 'locked') throw new DbError('locked', '잠금을 먼저 풀어 주세요.');

  const method = options.method || 'GET';
  const hasBody = options.body !== undefined;
  let res;
  try {
    res = await fetch(dbUrl(path), {
      method,
      headers: hasBody ? { 'Content-Type': 'application/json' } : {},
      body: hasBody ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    });
  } catch (_err) {
    throw new DbError('network', 'Firebase에 연결하지 못했어요. 인터넷 연결이나 DB 주소를 확인해 주세요.');
  }

  if (res.status === 401 || res.status === 403) {
    throw new DbError('permission', '권한이 없어요. Firebase 규칙에서 studio 경로 읽기·쓰기를 허용해 주세요.');
  }

  if (!res.ok) {
    throw new DbError('other', `Firebase 요청이 실패했어요 (${res.status}). 잠시 후 다시 시도해 주세요.`);
  }

  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch (_err) { return null; }
}

/* ---------- 실시간(SSE) 스트림 ---------- */

function pathSegments(path) {
  return String(path || '').split('/').filter((seg) => seg.length > 0);
}

function setAtPath(root, path, value) {
  const segs = pathSegments(path);
  if (segs.length === 0) {
    if (value === undefined) return root;
    return value && typeof value === 'object' ? value : null;
  }
  let tree = root && typeof root === 'object' ? root : {};
  let node = tree;
  for (let i = 0; i < segs.length - 1; i += 1) {
    const key = segs[i];
    if (!node[key] || typeof node[key] !== 'object') node[key] = {};
    node = node[key];
  }
  const last = segs[segs.length - 1];
  if (value === null || value === undefined) delete node[last];
  else node[last] = value;
  return tree;
}

function closeStreams() {
  for (const entry of rt.streams) {
    try { entry.close(); } catch (_err) { /* ignore */ }
  }
  rt.streams = [];
}

function markStreamOpen() {
  conn.connected = true;
  conn.everConnected = true;
  conn.timedOut = false;
  if (conn.timer) {
    clearTimeout(conn.timer);
    conn.timer = null;
  }
  recomputeConn();
}

async function startStream(path, onValue, gen) {
  const local = { tree: null };
  let source = null;
  let closed = false;

  const emit = () => {
    if (closed || gen !== rt.gen) return;
    onValue(local.tree);
  };

  const applyEvent = (kind, raw) => {
    let payload = null;
    try { payload = JSON.parse(raw); } catch (_err) { return; }
    if (!payload || typeof payload !== 'object') return;
    if (kind === 'put') {
      local.tree = setAtPath(local.tree, payload.path || '/', payload.data === undefined ? null : payload.data);
    } else if (kind === 'patch') {
      const data = payload.data;
      if (data && typeof data === 'object') {
        for (const [key, value] of Object.entries(data)) {
          local.tree = setAtPath(local.tree, `${payload.path || ''}/${key}`, value === undefined ? null : value);
        }
      }
    } else if (kind === 'cancel') {
      local.tree = setAtPath(local.tree, payload.path || '/', null);
    }
    emit();
  };

  // 첫 스냅샷을 받아 두면 연결 상태도 함께 확인된다(권한·네트워크 오류 → 오류 표시).
  const seed = await dbFetch(path);
  if (closed || gen !== rt.gen) return;
  local.tree = seed && typeof seed === 'object' ? seed : null;
  emit();

  const open = () => {
    if (closed || gen !== rt.gen) return;
    try { source = new EventSource(dbUrl(path)); } catch (_err) { return; }

    source.addEventListener('put', (event) => applyEvent('put', event.data));
    source.addEventListener('patch', (event) => applyEvent('patch', event.data));
    source.addEventListener('cancel', (event) => applyEvent('cancel', event.data));

    source.onopen = () => markStreamOpen();
    source.onerror = () => {
      if (closed || gen !== rt.gen) return;
      conn.connected = false;
      if (source && source.readyState === 2) {
        handleStreamProblem(gen);
      } else {
        recomputeConn();
      }
    };
  };
  open();

  rt.streams.push({
    close: () => {
      closed = true;
      if (source) {
        try { source.close(); } catch (_err) { /* ignore */ }
        source = null;
      }
    },
  });
}

let reconnectTimer = null;
function scheduleReconnect(delay = 8000) {
  if (reconnectTimer || state.mode !== 'connected') return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (state.mode === 'connected') connectRealtime();
  }, delay);
}

let streamProbeBusy = false;
async function handleStreamProblem(gen) {
  if (gen !== rt.gen || streamProbeBusy || state.mode !== 'connected') return;
  streamProbeBusy = true;
  try {
    await dbFetch(DB_ROOT);
    if (gen !== rt.gen) return;
    // DB는 읽히는데 스트림만 끊겼다 → 잠시 뒤 스트림을 다시 연다.
    scheduleReconnect(1500);
  } catch (err) {
    if (gen !== rt.gen) return;
    conn.permError = (err && err.message) || 'Firebase 연결에 문제가 있어요.';
    recomputeConn();
    if (err && err.kind === 'network') scheduleReconnect();
  } finally {
    streamProbeBusy = false;
  }
}

function armConnectTimeout(gen) {
  conn.timer = setTimeout(() => {
    if (gen !== rt.gen) return;
    if (!conn.everConnected) {
      conn.timedOut = true;
      recomputeConn();
    }
  }, CONNECT_TIMEOUT_MS);
}

async function connectRealtime() {
  const gen = ++rt.gen;
  closeStreams();
  resetConn();
  recomputeConn();
  armConnectTimeout(gen);

  try {
    await Promise.all([
      startStream(`${DB_ROOT}/messages`, (val) => {
        messages = snapshotToMessages(val);
        loaded.messages = true;
        renderChat();
      }, gen),
      startStream(`${DB_ROOT}/todos`, (val) => {
        todos = snapshotToTodos(val);
        loaded.todos = true;
        renderTodo();
      }, gen),
      startStream(`${DB_ROOT}/members`, (val) => {
        memberData = snapshotToMembers(val);
        loaded.members = true;
        renderMembers();
      }, gen),
    ]);
  } catch (err) {
    if (gen !== rt.gen) return;
    if (conn.timer) { clearTimeout(conn.timer); conn.timer = null; }
    if (err && err.kind === 'locked') return;
    conn.permError = (err && err.message) || 'Firebase 연결에 문제가 있어요.';
    recomputeConn();
    if (!err || err.kind === 'network') scheduleReconnect();
  }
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

function updateLockUi() {
  const unlocked = state.mode !== 'locked';

  const lockBtn = $('#lockBtn');
  if (lockBtn) lockBtn.hidden = !unlocked;
  const lockNowBtn = $('#lockNowBtn');
  if (lockNowBtn) lockNowBtn.disabled = !unlocked;

  const badge = $('#lockBadge');
  if (badge) setBadge(badge, unlocked ? '열림' : '잠김', unlocked ? 'ok' : 'warn');

  const row = $('#lockStatusRow');
  const text = $('#lockStatus');
  if (row && text) {
    row.className = `conn-status${unlocked ? ' is-ok' : ' is-wait'}`;
    text.textContent = unlocked
      ? '잠금이 풀려 있어요. 이 브라우저에서는 다시 열어도 잠금 화면을 건너뛰어요. 잠그려면 잠금 버튼을 눌러 주세요.'
      : '잠겨 있어요. 패스코드를 입력하면 채팅과 할일이 열려요.';
  }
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

  for (const id of ['todoTitle', 'todoDetail', 'todoAssignee', 'todoCategory', 'todoAddBtn']) {
    const node = document.getElementById(id);
    if (node) node.disabled = !connected;
  }
  const todoHint = $('#todoHint');
  if (todoHint) todoHint.hidden = connected;

  const disconnectBtn = $('#fbDisconnectBtn');
  if (disconnectBtn) disconnectBtn.hidden = !(connected && state.fbUrl);

  updateClaudeKeyUi();
  updateLockUi();
}

function renderAll() {
  renderMembers();
  renderChat();
  renderTodo();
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

  messages = [];
  todos = [];
  memberData = {};
  loaded = { messages: false, todos: false, members: false };
  statPanelKind = null;

  setLockedChrome(true);

  const msg = $('#unlockMsg');
  if (msg) {
    msg.textContent = message;
    msg.className = message ? 'field-msg is-error' : 'field-msg';
  }
  const input = $('#passcodeInput');
  if (input) {
    input.value = '';
    input.type = 'password';
  }
  const toggle = $('#passcodeToggle');
  if (toggle) {
    toggle.textContent = '보기';
    toggle.setAttribute('aria-pressed', 'false');
  }
  const unlockBtn = $('#unlockBtn');
  if (unlockBtn) {
    unlockBtn.disabled = false;
    unlockBtn.textContent = '열기';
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
  if (fbStatus) fbStatus.textContent = '패스코드를 입력해 잠금을 풀면 Firebase에 연결돼요.';
  const fbRow = $('#fbStatusRow');
  if (fbRow) fbRow.className = 'conn-status is-wait';

  updateModeUi();
  renderAll();

  if (input) {
    requestAnimationFrame(() => { if (state.mode === 'locked') input.focus(); });
  }
}

/** 잠금을 푼 뒤 스튜디오를 연다. DB 주소가 있으면 실시간 연결, 없으면 데모 모드. */
function enterStudio() {
  if (state.fbUrl) {
    state.mode = 'connected';
    setLockedChrome(false);
    messages = [];
    todos = [];
    memberData = {};
    loaded = { messages: false, todos: false, members: false };
    if (state.activeTab === 'locked') state.activeTab = 'chat';
    updateModeUi();
    renderAll();
    connectRealtime();
  } else {
    enterDemoMode();
  }
}

function enterDemoMode() {
  state.mode = 'demo';
  rt.gen += 1;
  closeStreams();
  resetConn();
  setLockedChrome(false);

  const demo = buildDemoData();
  messages = demo.messages;
  todos = demo.todos;
  memberData = {};
  loaded = { messages: true, todos: true, members: true };
  updateModeUi();
  renderAll();
  applyConn('demo');
}

/** 헤더·설정의 잠금 버튼: 저장된 잠금 해제 표시를 지우고 즉시 잠금 화면으로 돌아간다. */
function lockNow() {
  if (state.mode === 'locked') return;
  storageRemove(STORAGE_KEY_UNLOCKED);
  showLockScreen('');
  toast('스튜디오를 잠갔어요. 다시 열려면 패스코드를 입력해 주세요.');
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

/* ---------- 탭 ---------- */

const TAB_NAMES = ['chat', 'todo', 'settings'];

function setActiveTab(name, options = {}) {
  const { focus = false, updateHash = true } = options;
  const tabName = TAB_NAMES.includes(name) ? name : 'chat';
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
  if (focus) {
    const activeBtn = $(`.tab[data-tab="${tabName}"]`);
    if (activeBtn) activeBtn.focus();
  }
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

/* ---------- 이벤트 ---------- */

function handleWriteError(err, fallbackMessage) {
  if (err && err.kind === 'locked') {
    lockNow();
    return false;
  }
  if (err && err.kind === 'permission') {
    toast('권한이 없어 저장하지 못했어요. Firebase 규칙을 확인해 주세요.');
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

  // 패스코드 잠금 해제 폼
  const unlockForm = $('#unlockForm');
  if (unlockForm) {
    unlockForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = $('#passcodeInput');
      const msg = $('#unlockMsg');
      const btn = $('#unlockBtn');
      const value = input ? input.value.trim() : '';

      const fail = (text) => {
        if (msg) {
          msg.textContent = text;
          msg.className = 'field-msg is-error';
        }
      };

      if (!value) { fail('패스코드를 입력해 주세요.'); if (input) input.focus(); return; }

      if (msg) { msg.textContent = ''; msg.className = 'field-msg'; }
      if (btn) { btn.disabled = true; btn.textContent = '확인 중…'; }

      try {
        const ok = await verifyPasscode(value);
        if (!ok) {
          fail('패스코드가 올바르지 않아요.');
          if (input) { input.value = ''; input.focus(); }
          return;
        }
        if (!storageSet(STORAGE_KEY_UNLOCKED, PASSCODE_HASH)) {
          toast('브라우저 저장소를 쓸 수 없어 이번 방문에만 열려요.');
        }
        if (input) input.value = '';
        enterStudio();
        toast('잠금을 풀었어요. 스튜디오를 열었습니다.');
      } catch (_err) {
        fail('패스코드를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
        if (input) input.focus();
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '열기'; }
      }
    });
  }

  const passcodeToggle = $('#passcodeToggle');
  if (passcodeToggle) {
    passcodeToggle.addEventListener('click', () => {
      const input = $('#passcodeInput');
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      passcodeToggle.textContent = show ? '숨기기' : '보기';
      passcodeToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  }

  for (const id of ['lockBtn', 'lockNowBtn']) {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', lockNow);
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
      } catch (err) {
        handleWriteError(err, '할일을 추가하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
      }
    });
  }

  // 할일 상태 변경 · 삭제
  const board = $('#todoBoard');
  if (board) {
    board.addEventListener('click', async (event) => {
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
          } else if (COLUMNS.some((c) => c.id === action)) {
            await dbFetch(`${DB_ROOT}/todos/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: action } });
          }
        } catch (err) {
          handleWriteError(err, '할일을 변경하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
        }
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

  // Firebase 설정 저장 (DB 주소만)
  const fbForm = $('#fbForm');
  if (fbForm) {
    fbForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const urlInput = $('#fbUrlInput');
      const urlMsg = $('#fbUrlMsg');

      const urlResult = normalizeDbUrl(urlInput.value);
      if (!urlResult.ok) {
        if (urlMsg) { urlMsg.textContent = urlResult.error; urlMsg.className = 'field-msg is-error'; }
        urlInput.focus();
        return;
      }
      if (urlMsg) { urlMsg.textContent = ''; urlMsg.className = 'field-msg'; }

      const changed = urlResult.url !== state.fbUrl;

      if (!storageSet(STORAGE_KEY_DB, urlResult.url)) {
        toast('브라우저 저장소를 쓸 수 없어 이번 방문에만 연결할게요.');
      }
      state.fbUrl = urlResult.url;
      urlInput.value = state.fbUrl;

      if (state.mode === 'locked') return;
      if (state.mode === 'connected') {
        connectRealtime();
        toast(changed ? 'Firebase 주소를 저장하고 연결을 새로 맺었어요.' : '설정을 다시 저장하고 연결을 새로 맺었어요.');
      } else {
        enterStudio();
        toast('Firebase 주소를 저장했어요. 실시간으로 연결합니다.');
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
      if (!confirm('저장된 Firebase 주소를 지우고 데모 모드로 돌아갈까요?')) return;
      storageRemove(STORAGE_KEY_DB);
      state.fbUrl = '';
      const urlInput = $('#fbUrlInput');
      if (urlInput) urlInput.value = '';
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
}

/** canWrite()의 조용한 판: 토스트·탭 이동 없이 지금 보낼 수 있는 상태인지만 본다. */
function canWriteNow() {
  if (state.mode !== 'connected') return false;
  if (state.conn === 'error' && conn.permError) return false;
  return true;
}

function canWrite() {
  if (state.mode === 'locked') {
    toast('잠금을 풀어야 채팅과 할일을 쓸 수 있어요.');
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

// `?db=...` 쿼리로 Firebase DB 주소를 전달받으면 localStorage에 저장하고 주소창에서 쿼리를 지운다.
// (예전 `?db=...&key=...` 링크도 호환: db만 저장하고 key는 무시한다.)
function takeConfigFromQuery() {
  const out = { db: '', dbError: '' };
  let params;
  try {
    params = new URLSearchParams(location.search);
  } catch (_err) {
    return out;
  }
  if (!params.has('db') && !params.has('key')) return out;

  const rawDb = params.get('db') || '';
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
  return out;
}

async function init() {
  const todayLabel = $('#todayLabel');
  if (todayLabel) todayLabel.textContent = dayFmt.format(new Date());

  applySkin(initialSkin(), { save: false });

  bindEvents();

  const fromQuery = takeConfigFromQuery();
  let storedUrl = storageGet(STORAGE_KEY_DB) || '';

  if (fromQuery.db) {
    storedUrl = fromQuery.db;
    storageSet(STORAGE_KEY_DB, fromQuery.db);
  }

  const checkedUrl = storedUrl ? normalizeDbUrl(storedUrl) : { ok: false, error: '' };
  if (checkedUrl.ok) state.fbUrl = checkedUrl.url;
  else if (storedUrl) storageRemove(STORAGE_KEY_DB);

  const urlInput = $('#fbUrlInput');
  if (urlInput) urlInput.value = state.fbUrl;

  setActiveTab(initialTabFromHash(), { updateHash: false });

  if (fromQuery.dbError && $('#fbUrlMsg')) {
    const msg = $('#fbUrlMsg');
    msg.textContent = fromQuery.dbError;
    msg.className = 'field-msg is-error';
  }

  updateClaudeKeyUi();

  // 데모 모드든 Firebase 연결 모드든 항상 패스코드 잠금을 먼저 거친다.
  if (isUnlocked()) {
    enterStudio();
  } else {
    showLockScreen('');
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
