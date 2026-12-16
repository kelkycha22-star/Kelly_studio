/* Kelly 스튜디오 — app.js
 *
 * - 정적 페이지(GitHub Pages) 하나로 동작한다. 빌드·외부 SDK 없음.
 * - Firebase Realtime Database 주소·Web API Key·로그인 토큰·Claude API 키는
 *   이 브라우저의 localStorage에만 저장된다. 저장소 코드나 서버로 보내지 않는다.
 * - Firebase DB 주소와 Web API Key가 저장되어 있으면 **이메일/비밀번호 로그인**을
 *   거쳐야만 채팅·할일을 읽고 쓸 수 있다(잠금 화면).
 * - 인증: Identity Toolkit REST(순수 fetch)
 * - 데이터: Realtime Database REST + SSE 스트림. 모든 요청에 `?auth=<idToken>`을 붙인다.
 */

const STORAGE_KEY_DB = 'kellyStudio.firebaseUrl';
const STORAGE_KEY_API = 'kellyStudio.firebaseApiKey';
const STORAGE_KEY_CLAUDE = 'kellyStudio.claudeKey';
const STORAGE_KEY_AUTH = 'kellyStudio.auth';

const DB_ROOT = 'studio';
const CONNECT_TIMEOUT_MS = 12000;
const TOKEN_MARGIN_MS = 5 * 60 * 1000; // 만료 5분 전에 미리 갱신
const SESSION_TICK_MS = 60 * 1000;

const IDENTITY_SIGNIN_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword';
const SECURETOKEN_URL = 'https://securetoken.googleapis.com/v1/token';

/* ---------- 사람들 ---------- */

const PEOPLE = {
  kelly: { id: 'kelly', name: 'Kelly', role: '나', short: 'K', color: '#a493e6', color2: '#7561c9', dot: '#8a78d6' },
  bibi:  { id: 'bibi',  name: 'bibi',  role: '피클',  short: 'b', color: '#a493e6', color2: '#7a66cc', dot: '#8a78d6' },
  claude:{ id: 'claude',name: '클로드', role: 'Claude', short: 'C', color: '#e3a781', color2: '#c4784f', dot: '#cf8659' },
  lucia: { id: 'lucia', name: '루시아', role: '뮤즈',  short: 'L', color: '#8db9ef', color2: '#4f86cf', dot: '#5c8fd6' },
};

const MEMBERS = {
  bibi:   { name: 'bibi',   roleTag: '피클',   fullRole: '개인 비서 · 실행 담당', demoStatus: 'working', demoNote: '오늘 할 일을 정리하고 있어요' },
  claude: { name: '클로드', roleTag: 'Claude', fullRole: '기획 · 글 다듬기',     demoStatus: 'working', demoNote: '기획안 초안을 다듬고 있어요' },
  lucia:  { name: '루시아', roleTag: '뮤즈',   fullRole: '콘텐츠 · 인스타 분석', demoStatus: 'online',  demoNote: '콘텐츠 아이디어를 메모 중이에요' },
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
  mode: 'demo', // 'demo' | 'setup' | 'locked' | 'connected'
  fbUrl: '',
  apiKey: '',
  activeTab: 'chat',
  conn: 'demo',
  connMessage: '',
};

let messages = [];
let todos = [];
let memberData = {};
let loaded = { messages: false, todos: false, members: false };

/** 로그인 세션(이 브라우저에만 보관). 토큰 값은 화면·로그에 남기지 않는다. */
let auth = { idToken: '', refreshToken: '', expiresAt: 0, email: '' };

const rt = {
  gen: 0,
  streams: [],
  lastRefreshAt: 0,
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
      { id: 'demo-2', sender: 'claude', text: '진행 중인 기획안 초안을 다듬어서 공유할게요. 의견 주시면 좋겠어요.', ts: now - 41 * min },
      { id: 'demo-3', sender: 'lucia',  text: '콘텐츠 아이디어가 떠올라서 메모해 뒀어요. 할일 보드에도 추가해 둘게요.', ts: now - 33 * min },
      { id: 'demo-4', sender: 'kelly',  text: '셋 다 고마워요. 할일 보드에 하나씩 올려서 같이 확인해요.', ts: now - 21 * min },
    ],
    todos: [
      { id: 'demo-t1', title: '주간 일정 정리하기', assignee: 'bibi',   status: 'doing', createdAt: now - 3 * 3600000 },
      { id: 'demo-t2', title: '기획안 초안 다듬기', assignee: 'claude', status: 'todo',  createdAt: now - 2 * 3600000 },
      { id: 'demo-t3', title: '콘텐츠 아이디어 메모 정리', assignee: 'lucia', status: 'done', createdAt: now - 5 * 3600000 },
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

function snapshotToTodos(val) {
  if (!val || typeof val !== 'object') return [];
  return Object.entries(val)
    .filter(([, v]) => v && typeof v === 'object' && typeof v.title === 'string' && v.title.trim() !== '')
    .map(([id, v]) => ({
      id,
      title: String(v.title).slice(0, 200),
      assignee: typeof v.assignee === 'string' && v.assignee.trim() ? v.assignee.trim().slice(0, 32) : 'kelly',
      status: COLUMNS.some((c) => c.id === v.status) ? v.status : 'todo',
      createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : 0,
    }))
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
  if (state.mode === 'demo' || state.mode === 'setup') {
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
    initial.textContent = person.short;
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

function buildMessageEl(msg) {
  const person = senderInfo(msg.sender);
  const node = $('#tpl-message').content.firstElementChild.cloneNode(true);
  if (msg.sender === 'kelly') node.classList.add('msg--own');
  node.style.setProperty('--mc', person.color);
  node.style.setProperty('--mc2', person.color2);

  $('.msg__avatar', node).textContent = person.short;
  const name = $('.msg__name', node);
  name.textContent = person.role && msg.sender !== 'kelly' ? `${person.name} · ${person.role}` : person.name;
  $('.msg__time', node).textContent = formatTime(msg.ts);
  $('.msg__bubble', node).textContent = msg.text;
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
  if (state.mode === 'demo' || state.mode === 'setup') {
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
  if (firstRender || nearBottom) {
    requestAnimationFrame(scrollChatToBottom);
  }
}

/* ---------- 할일 보드 ---------- */

function buildTodoEl(todo, interactive) {
  const person = senderInfo(todo.assignee);
  const node = $('#tpl-todo').content.firstElementChild.cloneNode(true);
  if (todo.status === 'done') node.classList.add('todo--done');

  $('.todo__title', node).textContent = todo.title;
  const assignee = $('.todo__assignee', node);
  assignee.style.setProperty('--mc', person.dot);
  $('.todo__assigneeName', node).textContent = person.name;
  $('.todo__time', node).textContent = formatTime(todo.createdAt);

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

    const list = todos.filter((t) => t.status === col.id);
    head.append(title, el('span', 'column__count', String(list.length)));
    colEl.appendChild(head);

    const cards = el('div', 'column__cards');
    if (list.length === 0) {
      const emptyText = col.id === 'done' ? '완료한 일이 아직 없어요' : '여기에 할일이 표시돼요';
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
  if (state.mode === 'demo' || state.mode === 'setup') {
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

/* ---------- 인증 (Identity Toolkit REST) ---------- */

class AuthError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'AuthError';
    this.code = code || '';
  }
}

function loginErrorMessage(raw, status) {
  const code = String(raw || '').toUpperCase();
  if (code.includes('INVALID_LOGIN_CREDENTIALS') || code.includes('INVALID_PASSWORD') || code.includes('EMAIL_NOT_FOUND')) {
    return '이메일 또는 비밀번호가 올바르지 않아요.';
  }
  if (code.includes('INVALID_EMAIL') || code.includes('MISSING_EMAIL')) return '이메일 형식을 확인해 주세요.';
  if (code.includes('MISSING_PASSWORD')) return '비밀번호를 입력해 주세요.';
  if (code.includes('USER_DISABLED')) return '이 계정은 사용이 중지된 상태예요. Firebase 콘솔에서 확인해 주세요.';
  if (code.includes('TOO_MANY_ATTEMPTS')) return '시도가 너무 많아요. 잠시 후 다시 시도해 주세요.';
  if (code.includes('OPERATION_NOT_ALLOWED')) {
    return '이 Firebase 프로젝트에서 이메일/비밀번호 로그인이 꺼져 있어요. 콘솔 → Authentication → Sign-in method에서 Email/Password를 사용 설정해 주세요.';
  }
  if (code.includes('API_KEY_INVALID') || code.includes('API KEY NOT VALID') || code.includes('INVALID_API_KEY')) {
    return 'Firebase Web API Key가 올바르지 않아요. 연동 설정에서 다시 확인해 주세요.';
  }
  if (code.includes('CONFIGURATION_NOT_FOUND') || code.includes('PERMISSION_DENIED')) {
    return '이 프로젝트에서 Authentication을 쓸 수 없어요. Firebase 콘솔 → Authentication에서 시작하고 이메일/비밀번호를 켜 주세요.';
  }
  if (status === 429) return '시도가 너무 많아요. 잠시 후 다시 시도해 주세요.';
  return '로그인하지 못했어요. 이메일과 비밀번호를 확인해 주세요.';
}

async function identityPost(url, body, contentType = 'application/json') {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': contentType }, body });
  } catch (_err) {
    throw new AuthError('네트워크에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.', 'NETWORK');
  }
  let data = null;
  try { data = await res.json(); } catch (_err) { data = null; }
  if (!res.ok) {
    const raw = data && data.error ? String(data.error.message || data.error.code || '') : '';
    throw new AuthError(loginErrorMessage(raw, res.status), raw || `HTTP_${res.status}`);
  }
  if (!data) throw new AuthError('로그인 응답을 읽지 못했어요. 잠시 후 다시 시도해 주세요.', 'BAD_RESPONSE');
  return data;
}

function loadAuth() {
  const raw = storageGet(STORAGE_KEY_AUTH);
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.idToken === 'string' && typeof parsed.refreshToken === 'string' && parsed.idToken) {
      auth = {
        idToken: parsed.idToken,
        refreshToken: parsed.refreshToken,
        expiresAt: Number(parsed.expiresAt) || 0,
        email: typeof parsed.email === 'string' ? parsed.email : '',
      };
    }
  } catch (_err) { /* ignore */ }
}

function saveAuth() {
  storageSet(STORAGE_KEY_AUTH, JSON.stringify({
    idToken: auth.idToken,
    refreshToken: auth.refreshToken,
    expiresAt: auth.expiresAt,
    email: auth.email,
  }));
}

function clearAuth() {
  auth = { idToken: '', refreshToken: '', expiresAt: 0, email: '' };
  storageRemove(STORAGE_KEY_AUTH);
}

function hasSession() {
  return !!(auth.idToken || auth.refreshToken);
}

function tokenFresh() {
  return !!auth.idToken && Date.now() < auth.expiresAt - TOKEN_MARGIN_MS;
}

let refreshing = null;
let lastRefreshFail = '';

/** refreshToken으로 idToken을 갱신한다. 성공하면 true. */
async function refreshAuth(force = false) {
  if (!auth.refreshToken || !state.apiKey) return false;
  if (!force && tokenFresh()) return true;
  if (refreshing) return refreshing;

  refreshing = (async () => {
    lastRefreshFail = '';
    let res;
    try {
      res = await fetch(`${SECURETOKEN_URL}?key=${encodeURIComponent(state.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: auth.refreshToken }).toString(),
      });
    } catch (_err) {
      lastRefreshFail = 'network';
      return false;
    }
    let data = null;
    try { data = await res.json(); } catch (_err) { data = null; }
    if (!res.ok || !data) {
      lastRefreshFail = 'auth';
      return false;
    }
    const idToken = data.id_token || data.access_token || '';
    if (!idToken) {
      lastRefreshFail = 'auth';
      return false;
    }
    const expiresIn = Number(data.expires_in || data.expiresIn) || 3600;
    auth = {
      idToken,
      refreshToken: data.refresh_token || data.refreshToken || auth.refreshToken,
      expiresAt: Date.now() + expiresIn * 1000,
      email: auth.email,
    };
    saveAuth();
    rt.lastRefreshAt = Date.now();
    updateAuthUi();
    scheduleStreamRestart();
    return true;
  })();

  try {
    return await refreshing;
  } finally {
    refreshing = null;
  }
}

async function signIn(email, password) {
  if (!state.apiKey) {
    throw new AuthError('Firebase Web API Key가 저장되어 있지 않아요. 연동 설정에서 먼저 입력해 주세요.', 'NO_KEY');
  }
  const data = await identityPost(
    `${IDENTITY_SIGNIN_URL}?key=${encodeURIComponent(state.apiKey)}`,
    JSON.stringify({ email, password, returnSecureToken: true }),
  );
  if (!data.idToken || !data.refreshToken) {
    throw new AuthError('로그인 응답에 토큰이 없어요. 잠시 후 다시 시도해 주세요.', 'NO_TOKEN');
  }
  const expiresIn = Number(data.expiresIn) || 3600;
  auth = {
    idToken: data.idToken,
    refreshToken: data.refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
    email: typeof data.email === 'string' && data.email ? data.email : email,
  };
  saveAuth();
  rt.lastRefreshAt = 0;
  return auth;
}

let sessionTimer = null;
function startSessionTicker() {
  if (sessionTimer) return;
  sessionTimer = setInterval(async () => {
    if (state.mode !== 'connected' || !hasSession()) return;
    if (tokenFresh()) return;
    const ok = await refreshAuth(true);
    if (!ok && lastRefreshFail === 'auth') {
      endSession('로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
  }, SESSION_TICK_MS);

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    if (state.mode !== 'connected' || !hasSession() || tokenFresh()) return;
    const ok = await refreshAuth(true);
    if (!ok && lastRefreshFail === 'auth') {
      endSession('로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
  });
}

/* ---------- Realtime Database REST ---------- */

class DbError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'DbError';
    this.kind = kind; // 'auth' | 'permission' | 'network' | 'other'
  }
}

function dbBase() {
  return state.fbUrl;
}

function dbUrl(path) {
  const clean = String(path || '').replace(/^\/+/, '');
  return `${dbBase()}${clean ? `${clean}.json` : '.json'}`;
}

function withAuth(url) {
  const target = new URL(url);
  if (auth.idToken) target.searchParams.set('auth', auth.idToken);
  return target.toString();
}

async function dbFetch(path, options = {}, retried = false) {
  if (!auth.idToken) throw new DbError('auth', '로그인이 필요해요.');

  const method = options.method || 'GET';
  const hasBody = options.body !== undefined;
  let res;
  try {
    res = await fetch(withAuth(dbUrl(path)), {
      method,
      headers: hasBody ? { 'Content-Type': 'application/json' } : {},
      body: hasBody ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    });
  } catch (_err) {
    throw new DbError('network', 'Firebase에 연결하지 못했어요. 인터넷 연결이나 DB 주소를 확인해 주세요.');
  }

  if (res.status === 401 || res.status === 403) {
    if (!retried) {
      const refreshed = await refreshAuth(true);
      if (refreshed) return dbFetch(path, options, true);
      throw new DbError('auth', '로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
    throw new DbError('permission', '권한이 없어요. Firebase 규칙에서 로그인한 사용자에게 studio 경로 읽기·쓰기를 허용해 주세요.');
  }

  if (!res.ok) {
    throw new DbError('other', `Firebase 요청이 실패했어요 (${res.status}). 잠시 후 다시 시도해 주세요.`);
  }

  if (method === 'GET') {
    const text = await res.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch (_err) { return null; }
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

  // 첫 스냅샷을 받아 두면 인증 상태도 함께 확인된다(401 → 갱신 → 실패 시 잠금).
  const seed = await dbFetch(path);
  if (closed || gen !== rt.gen) return;
  local.tree = seed && typeof seed === 'object' ? seed : null;
  emit();

  const open = () => {
    if (closed || gen !== rt.gen) return;
    let url;
    try { url = withAuth(dbUrl(path)); } catch (_err) { return; }
    try { source = new EventSource(url); } catch (_err) { return; }

    source.addEventListener('put', (event) => applyEvent('put', event.data));
    source.addEventListener('patch', (event) => applyEvent('patch', event.data));
    source.addEventListener('cancel', (event) => applyEvent('cancel', event.data));
    source.addEventListener('auth_revoked', () => { handleStreamAuthProblem(gen); });

    source.onopen = () => markStreamOpen();
    source.onerror = () => {
      if (closed || gen !== rt.gen) return;
      conn.connected = false;
      if (source && source.readyState === 2) {
        handleStreamAuthProblem(gen);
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

let streamRestartTimer = null;
function scheduleStreamRestart() {
  if (streamRestartTimer || state.mode !== 'connected') return;
  streamRestartTimer = setTimeout(() => {
    streamRestartTimer = null;
    if (state.mode === 'connected') connectRealtime();
  }, 600);
}

let reconnectTimer = null;
function scheduleReconnect(delay = 8000) {
  if (reconnectTimer || state.mode !== 'connected') return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (state.mode === 'connected') connectRealtime();
  }, delay);
}

let authProbeBusy = false;
async function handleStreamAuthProblem(gen) {
  if (gen !== rt.gen || authProbeBusy || state.mode !== 'connected') return;
  authProbeBusy = true;
  const before = rt.lastRefreshAt;
  try {
    await dbFetch(DB_ROOT);
    if (gen !== rt.gen) return;
    if (rt.lastRefreshAt !== before) {
      // 토큰이 갱신됐다 → 새 토큰으로 스트림을 다시 연다.
      connectRealtime();
      return;
    }
    conn.permError = '실시간 연결이 거절됐어요. Firebase 규칙에서 로그인한 사용자에게 studio 경로 읽기·쓰기를 허용해 주세요.';
    recomputeConn();
  } catch (err) {
    if (gen !== rt.gen) return;
    if (err && err.kind === 'auth') {
      endSession('로그인이 만료됐어요. 다시 로그인해 주세요.');
      return;
    }
    conn.permError = (err && err.message) || 'Firebase 연결에 문제가 있어요.';
    recomputeConn();
    if (err && err.kind === 'network') scheduleReconnect();
  } finally {
    authProbeBusy = false;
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
    if (err && err.kind === 'auth') {
      endSession('로그인이 만료됐어요. 다시 로그인해 주세요.');
      return;
    }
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

function updateApiKeyUi() {
  const saved = !!state.apiKey;
  const input = $('#fbKeyInput');
  if (input) {
    input.placeholder = saved ? '저장된 키가 있어요 · 바꾸려면 새 키 입력' : 'AIza... (로그인 잠금에 필요)';
  }
  const msg = $('#fbKeyMsg');
  if (msg && !msg.classList.contains('is-error')) {
    msg.textContent = saved
      ? '이 브라우저(localStorage)에만 저장되어 있어요. 입력칸에는 다시 표시하지 않아요.'
      : 'Firebase 콘솔 → 프로젝트 설정 → 일반 → 웹 API 키 값을 붙여넣어 주세요.';
    msg.className = 'field-msg field-msg--muted';
  }
}

function updateAuthUi() {
  const signedIn = !!auth.idToken;

  const emailEl = $('#authEmail');
  if (emailEl) {
    emailEl.textContent = signedIn && auth.email ? auth.email : '';
    emailEl.hidden = !(signedIn && auth.email);
    emailEl.title = signedIn && auth.email ? `로그인: ${auth.email}` : '';
  }
  for (const id of ['logoutBtn', 'authLogoutBtn']) {
    const btn = document.getElementById(id);
    if (btn) btn.hidden = !signedIn;
  }

  const badge = $('#authBadge');
  if (badge) {
    if (signedIn) setBadge(badge, '로그인됨', 'ok');
    else if (state.mode === 'locked') setBadge(badge, '잠김', 'warn');
    else setBadge(badge, '로그아웃됨', '');
  }

  const row = $('#authStatusRow');
  const text = $('#authStatus');
  if (row && text) {
    let message = '';
    let tone = '';
    if (signedIn) {
      message = `${auth.email || '로그인한 계정'}으로 로그인되어 있어요. 채팅과 할일을 읽고 쓸 수 있어요.`;
      tone = 'ok';
    } else if (state.mode === 'locked') {
      message = '잠겨 있어요. 로그인하면 채팅과 할일이 열려요.';
      tone = 'wait';
    } else if (state.fbUrl && state.apiKey) {
      message = '로그인하면 스튜디오가 열려요.';
    } else {
      message = 'Firebase DB 주소와 Web API Key를 저장하면 이 페이지는 로그인해야 열려요.';
    }
    row.className = `conn-status${tone ? ` is-${tone}` : ''}`;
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

  for (const id of ['todoTitle', 'todoAssignee', 'todoAddBtn']) {
    const node = document.getElementById(id);
    if (node) node.disabled = !connected;
  }
  const todoHint = $('#todoHint');
  if (todoHint) todoHint.hidden = connected;

  const disconnectBtn = $('#fbDisconnectBtn');
  if (disconnectBtn) disconnectBtn.hidden = !connected;

  updateClaudeKeyUi();
  updateAuthUi();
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

  setLockedChrome(true);

  const msg = $('#loginMsg');
  if (msg) {
    msg.textContent = message;
    msg.className = message ? 'field-msg is-error' : 'field-msg';
  }
  const password = $('#loginPassword');
  if (password) {
    password.value = '';
    password.type = 'password';
    const toggle = $('#loginPwToggle');
    if (toggle) {
      toggle.textContent = '보기';
      toggle.setAttribute('aria-pressed', 'false');
    }
  }
  const loginBtn = $('#loginBtn');
  if (loginBtn) loginBtn.disabled = false;

  const pill = $('#connPill');
  if (pill) {
    pill.className = 'pill pill--error';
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

  const email = $('#loginEmail');
  if (email) {
    const storedEmail = email.dataset.email || '';
    if (storedEmail) email.value = storedEmail;
    requestAnimationFrame(() => {
      if (email.value) password && password.focus();
      else email.focus();
    });
  }
}

function endSession(message) {
  clearAuth();
  showLockScreen(message);
}

function beginSession() {
  const wasLocked = state.mode === 'locked';
  state.mode = 'connected';
  setLockedChrome(false);

  if (wasLocked) {
    messages = [];
    todos = [];
    memberData = {};
    loaded = { messages: false, todos: false, members: false };
  }

  if (state.activeTab === 'locked') state.activeTab = 'chat';
  updateModeUi();
  renderAll();
  connectRealtime();
  startSessionTicker();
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

function enterSetupMode(missing) {
  enterDemoMode();
  state.mode = 'setup';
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

function doLogout() {
  if (!hasSession()) return;
  if (!confirm('로그아웃하면 이 브라우저에서 채팅과 할일이 잠겨요. 계속할까요?')) return;
  clearAuth();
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

/* ---------- 이벤트 ---------- */

function handleWriteError(err, fallbackMessage) {
  if (err && err.kind === 'auth') {
    endSession('로그인이 만료됐어요. 다시 로그인해 주세요.');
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

  // 로그인 폼
  const loginForm = $('#loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const emailInput = $('#loginEmail');
      const passwordInput = $('#loginPassword');
      const msg = $('#loginMsg');
      const btn = $('#loginBtn');
      const email = emailInput.value.trim();
      const password = passwordInput.value;

      const fail = (text) => {
        if (msg) {
          msg.textContent = text;
          msg.className = 'field-msg is-error';
        }
      };

      if (!email) { fail('이메일을 입력해 주세요.'); emailInput.focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { fail('이메일 형식을 확인해 주세요.'); emailInput.focus(); return; }
      if (!password) { fail('비밀번호를 입력해 주세요.'); passwordInput.focus(); return; }

      if (msg) { msg.textContent = ''; msg.className = 'field-msg'; }
      if (btn) { btn.disabled = true; btn.textContent = '로그인 중…'; }

      try {
        await signIn(email, password);
        emailInput.dataset.email = email;
        passwordInput.value = '';
        beginSession();
        toast('로그인했어요. 스튜디오를 열었습니다.');
      } catch (err) {
        fail(err instanceof AuthError ? err.message : '로그인하지 못했어요. 잠시 후 다시 시도해 주세요.');
        passwordInput.value = '';
        passwordInput.focus();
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

  for (const id of ['logoutBtn', 'authLogoutBtn']) {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', doLogout);
  }

  // 잠금 화면에서 설정을 지우고 데모로 돌아가기
  const lockResetBtn = $('#lockResetBtn');
  if (lockResetBtn) {
    lockResetBtn.addEventListener('click', () => {
      if (!confirm('이 브라우저에 저장된 Firebase 설정(주소·키)과 로그인 정보를 지우고 데모 모드로 돌아갈까요?')) return;
      storageRemove(STORAGE_KEY_DB);
      storageRemove(STORAGE_KEY_API);
      clearAuth();
      state.fbUrl = '';
      state.apiKey = '';
      const urlInput = $('#fbUrlInput');
      if (urlInput) urlInput.value = '';
      const keyInput = $('#fbKeyInput');
      if (keyInput) keyInput.value = '';
      enterDemoMode();
      setActiveTab('chat');
      toast('저장된 설정을 지웠어요. 데모 모드로 돌아갑니다.');
    });
  }

  // 채팅 전송
  const chatForm = $('#chatForm');
  if (chatForm) {
    chatForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!canWrite()) return;
      const input = $('#chatInput');
      const senderEl = $('#chatSender');
      const text = input.value.trim();
      if (!text) {
        input.focus();
        return;
      }
      const sender = Object.prototype.hasOwnProperty.call(PEOPLE, senderEl.value) ? senderEl.value : 'kelly';
      try {
        await dbFetch(`${DB_ROOT}/messages`, {
          method: 'POST',
          body: { sender, text: text.slice(0, 500), ts: Date.now() },
        });
        input.value = '';
        input.focus();
      } catch (err) {
        handleWriteError(err, '메시지를 보내지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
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
      try {
        await dbFetch(`${DB_ROOT}/todos`, {
          method: 'POST',
          body: { title: title.slice(0, 80), assignee, status: 'todo', createdAt: Date.now() },
        });
        titleEl.value = '';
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
      if (!btn || !canWrite()) return;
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
    });
  }

  // Firebase 설정 저장 (DB 주소 + Web API Key)
  const fbForm = $('#fbForm');
  if (fbForm) {
    fbForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const urlInput = $('#fbUrlInput');
      const keyInput = $('#fbKeyInput');
      const urlMsg = $('#fbUrlMsg');
      const keyMsg = $('#fbKeyMsg');

      const urlResult = normalizeDbUrl(urlInput.value);
      if (!urlResult.ok) {
        if (urlMsg) { urlMsg.textContent = urlResult.error; urlMsg.className = 'field-msg is-error'; }
        urlInput.focus();
        return;
      }
      if (urlMsg) { urlMsg.textContent = ''; urlMsg.className = 'field-msg'; }

      const rawKey = keyInput.value.trim();
      const keyResult = rawKey ? normalizeApiKey(rawKey) : { ok: true, value: state.apiKey };
      if (!keyResult.ok) {
        if (keyMsg) { keyMsg.textContent = keyResult.error; keyMsg.className = 'field-msg is-error'; }
        keyInput.focus();
        return;
      }
      if (!keyResult.value) {
        if (keyMsg) {
          keyMsg.textContent = 'Web API Key를 입력해 주세요. 로그인 잠금에 꼭 필요해요.';
          keyMsg.className = 'field-msg is-error';
        }
        keyInput.focus();
        return;
      }
      if (keyMsg) { keyMsg.textContent = ''; keyMsg.className = 'field-msg field-msg--muted'; }

      const changed = urlResult.url !== state.fbUrl || keyResult.value !== state.apiKey;

      if (!storageSet(STORAGE_KEY_DB, urlResult.url) || !storageSet(STORAGE_KEY_API, keyResult.value)) {
        toast('브라우저 저장소를 쓸 수 없어 이번 방문에만 연결할게요.');
      }
      state.fbUrl = urlResult.url;
      state.apiKey = keyResult.value;
      urlInput.value = state.fbUrl;
      keyInput.value = '';
      updateApiKeyUi();

      if (changed) {
        clearAuth();
        showLockScreen('설정을 저장했어요. 로그인하면 채팅과 할일이 열립니다.');
        toast('Firebase 설정을 저장했어요. 로그인해 주세요.');
        return;
      }
      if (state.mode === 'connected') {
        connectRealtime();
        toast('설정을 다시 저장하고 연결을 새로 맺었어요.');
      } else {
        showLockScreen('');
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

  const fbDisconnectBtn = $('#fbDisconnectBtn');
  if (fbDisconnectBtn) {
    fbDisconnectBtn.addEventListener('click', () => {
      if (!confirm('저장된 Firebase 설정(주소·키)과 로그인 정보를 지우고 데모 모드로 돌아갈까요?')) return;
      storageRemove(STORAGE_KEY_DB);
      storageRemove(STORAGE_KEY_API);
      clearAuth();
      state.fbUrl = '';
      state.apiKey = '';
      const urlInput = $('#fbUrlInput');
      if (urlInput) urlInput.value = '';
      const keyInput = $('#fbKeyInput');
      if (keyInput) keyInput.value = '';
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

// `?db=...&key=...` 쿼리로 Firebase 설정을 전달받으면 localStorage에 저장하고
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

async function tryRestoreSession() {
  loadAuth();
  updateAuthUi();
  if (!hasSession()) {
    showLockScreen('');
    return;
  }
  if (!tokenFresh()) {
    const ok = await refreshAuth(true);
    if (!ok && lastRefreshFail !== 'network') {
      clearAuth();
      showLockScreen('로그인이 만료됐어요. 다시 로그인해 주세요.');
      return;
    }
  }
  beginSession();
}

async function init() {
  const todayLabel = $('#todayLabel');
  if (todayLabel) todayLabel.textContent = dayFmt.format(new Date());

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
  const checkedKey = storedKey ? normalizeApiKey(storedKey) : { ok: false, error: '' };

  if (checkedUrl.ok) state.fbUrl = checkedUrl.url;
  else if (storedUrl) storageRemove(STORAGE_KEY_DB);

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

  if (state.fbUrl && state.apiKey) {
    await tryRestoreSession();
  } else if (state.fbUrl || state.apiKey) {
    enterSetupMode(state.apiKey ? 'db' : 'key');
  } else {
    enterDemoMode();
  }

  updateClaudeKeyUi();
  updateAuthUi();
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
