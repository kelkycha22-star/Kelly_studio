/* Kelly 스튜디오 — app.js
 *
 * - 정적 페이지(GitHub Pages) 하나로 동작한다.
 * - Firebase Realtime Database 주소와 Claude API 키는 이 브라우저의
 *   localStorage에만 저장된다. 서버로 보내거나 저장소 코드에 쓰지 않는다.
 * - 채팅/할일/멤버 상태는 Firebase의 `studio` 경로 아래에서 실시간(onValue)으로 동기화된다.
 */

const FIREBASE_VERSION = '10.12.2';
const FIREBASE_APP_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`;
const FIREBASE_DB_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-database.js`;

const STORAGE_KEY_DB = 'kellyStudio.firebaseUrl';
const STORAGE_KEY_CLAUDE = 'kellyStudio.claudeKey';
const DB_ROOT = 'studio';
const CONNECT_TIMEOUT_MS = 12000;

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
  mode: 'demo', // 'demo' | 'connected'
  fbUrl: '',
  activeTab: 'chat',
  conn: 'demo',
  connMessage: '',
};

let messages = [];
let todos = [];
let memberData = {};
let loaded = { messages: false, todos: false, members: false };

const fb = { app: null, db: null, mods: null, unsubs: [], gen: 0 };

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

/* ---------- Firebase 스냅샷 정규화 ---------- */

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
  if (state.mode === 'demo') {
    applyConn('demo');
    return;
  }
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

function handleDbError(err) {
  const raw = err && (err.message || err.code) ? String(err.message || err.code) : '';
  if (/permission|PERMISSION_DENIED/i.test(raw)) {
    conn.permError = '권한이 없어요. Firebase 규칙에서 studio 경로의 읽기·쓰기를 허용한 뒤 다시 "저장하고 연결"을 눌러 주세요.';
  } else {
    conn.permError = 'Firebase 연결 오류가 났어요. 주소와 규칙을 확인한 뒤 다시 "저장하고 연결"을 눌러 주세요.';
  }
  if (conn.timer) {
    clearTimeout(conn.timer);
    conn.timer = null;
  }
  if (raw) console.warn('[Kelly 스튜디오] Firebase error:', raw);
  recomputeConn();
}

/* ---------- Firebase 연결 ---------- */

async function disconnectFirebase() {
  fb.gen += 1;
  for (const unsub of fb.unsubs) {
    try { unsub(); } catch (_err) { /* ignore */ }
  }
  fb.unsubs = [];
  if (fb.app && fb.mods && fb.mods.app) {
    try {
      if (typeof fb.mods.app.deleteApp === 'function') await fb.mods.app.deleteApp(fb.app);
      else if (typeof fb.mods.app.terminate === 'function') await fb.mods.app.terminate(fb.app);
    } catch (_err) { /* ignore */ }
  }
  fb.app = null;
  fb.db = null;
  fb.mods = null;
}

async function connectFirebase(url) {
  await disconnectFirebase();
  const gen = ++fb.gen;
  resetConn();
  recomputeConn();

  conn.timer = setTimeout(() => {
    if (gen !== fb.gen) return;
    if (!conn.everConnected) {
      conn.timedOut = true;
      recomputeConn();
    }
  }, CONNECT_TIMEOUT_MS);

  let appMod;
  let dbMod;
  try {
    [appMod, dbMod] = await Promise.all([import(FIREBASE_APP_URL), import(FIREBASE_DB_URL)]);
  } catch (err) {
    if (gen !== fb.gen) return;
    if (conn.timer) { clearTimeout(conn.timer); conn.timer = null; }
    conn.permError = 'Firebase 모듈을 불러오지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
    recomputeConn();
    return;
  }
  if (gen !== fb.gen) return;

  let app;
  let db;
  try {
    app = appMod.initializeApp({ databaseURL: url }, `kelly-studio-${gen}`);
    db = dbMod.getDatabase(app);
  } catch (err) {
    if (conn.timer) { clearTimeout(conn.timer); conn.timer = null; }
    conn.permError = 'Firebase 초기화에 실패했어요. DB 주소를 확인한 뒤 다시 시도해 주세요.';
    recomputeConn();
    return;
  }
  fb.app = app;
  fb.db = db;
  fb.mods = { app: appMod, db: dbMod };

  const sub = (path, onSnap) => {
    const r = dbMod.ref(db, path);
    const unsub = dbMod.onValue(
      r,
      (snap) => { if (gen === fb.gen) onSnap(snap); },
      (err) => { if (gen === fb.gen) handleDbError(err); },
    );
    fb.unsubs.push(unsub);
  };

  // 실제 연결 상태(.info/connected)
  const connRef = dbMod.ref(db, '.info/connected');
  const unConn = dbMod.onValue(
    connRef,
    (snap) => {
      if (gen !== fb.gen) return;
      const isConnected = snap.val() === true;
      conn.connected = isConnected;
      if (isConnected) {
        conn.everConnected = true;
        conn.timedOut = false;
        if (conn.timer) { clearTimeout(conn.timer); conn.timer = null; }
      }
      recomputeConn();
    },
    (err) => { if (gen === fb.gen) handleDbError(err); },
  );
  fb.unsubs.push(unConn);

  sub(`${DB_ROOT}/messages`, (snap) => {
    messages = snapshotToMessages(snap.val());
    loaded.messages = true;
    renderChat();
  });

  sub(`${DB_ROOT}/todos`, (snap) => {
    todos = snapshotToTodos(snap.val());
    loaded.todos = true;
    renderTodo();
  });

  sub(`${DB_ROOT}/members`, (snap) => {
    memberData = snapshotToMembers(snap.val());
    loaded.members = true;
    renderMembers();
  });
}

/* ---------- 모드 전환 ---------- */

function hasClaudeKey() {
  return !!storageGet(STORAGE_KEY_CLAUDE);
}

function updateClaudeKeyUi() {
  const saved = hasClaudeKey();
  const badge = $('#claudeKeyBadge');
  if (badge) setBadge(badge, saved ? '저장됨' : '저장 안 됨', saved ? 'ok' : '');
  const input = $('#claudeKeyInput');
  if (input) {
    input.placeholder = saved ? '저장된 키가 있어요 · 바꾸려면 새 키 입력' : 'sk-ant-... (선택)';
  }
  const delBtn = $('#claudeKeyDeleteBtn');
  if (delBtn) delBtn.hidden = !saved;
  const msg = $('#claudeKeyMsg');
  if (msg) {
    msg.textContent = saved
      ? '이 브라우저(localStorage)에만 저장되어 있어요. 입력칸에는 다시 표시하지 않아요.'
      : '아직 저장된 키가 없어요. 선택 사항이라 지금은 비워 둬도 괜찮아요.';
    msg.className = 'field-msg field-msg--muted';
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

  for (const id of ['todoTitle', 'todoAssignee', 'todoAddBtn']) {
    const node = document.getElementById(id);
    if (node) node.disabled = !connected;
  }
  const todoHint = $('#todoHint');
  if (todoHint) todoHint.hidden = connected;

  const disconnectBtn = $('#fbDisconnectBtn');
  if (disconnectBtn) disconnectBtn.hidden = !connected;

  updateClaudeKeyUi();
}

function renderAll() {
  renderMembers();
  renderChat();
  renderTodo();
}

function enterDemoMode() {
  state.mode = 'demo';
  resetConn();
  const demo = buildDemoData();
  messages = demo.messages;
  todos = demo.todos;
  memberData = {};
  loaded = { messages: true, todos: true, members: true };
  updateModeUi();
  renderAll();
  applyConn('demo');
}

function enterConnectedMode() {
  state.mode = 'connected';
  resetConn();
  messages = [];
  todos = [];
  memberData = {};
  loaded = { messages: false, todos: false, members: false };
  updateModeUi();
  renderAll();
  connectFirebase(state.fbUrl);
}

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

/* ---------- 이벤트 ---------- */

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
        await fb.mods.db.push(fb.mods.db.ref(fb.db, `${DB_ROOT}/messages`), {
          sender,
          text: text.slice(0, 500),
          ts: Date.now(),
        });
        input.value = '';
        input.focus();
      } catch (err) {
        console.warn('[Kelly 스튜디오] chat send failed');
        toast('메시지를 보내지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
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
        await fb.mods.db.push(fb.mods.db.ref(fb.db, `${DB_ROOT}/todos`), {
          title: title.slice(0, 80),
          assignee,
          status: 'todo',
          createdAt: Date.now(),
        });
        titleEl.value = '';
        titleEl.focus();
      } catch (err) {
        console.warn('[Kelly 스튜디오] todo add failed');
        toast('할일을 추가하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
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
      const dbMod = fb.mods.db;
      try {
        if (action === 'delete') {
          if (!confirm('이 할일을 삭제할까요?')) return;
          await dbMod.remove(dbMod.ref(fb.db, `${DB_ROOT}/todos/${id}`));
        } else if (COLUMNS.some((c) => c.id === action)) {
          await dbMod.update(dbMod.ref(fb.db, `${DB_ROOT}/todos/${id}`), { status: action });
        }
      } catch (err) {
        console.warn('[Kelly 스튜디오] todo update failed');
        toast('할일을 변경하지 못했어요. Firebase 규칙과 연결 상태를 확인해 주세요.');
      }
    });
  }

  // Firebase 저장 / 해제
  const fbForm = $('#fbForm');
  if (fbForm) {
    fbForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('#fbUrlInput');
      const msg = $('#fbUrlMsg');
      const result = normalizeDbUrl(input.value);
      if (!result.ok) {
        if (msg) {
          msg.textContent = result.error;
          msg.className = 'field-msg is-error';
        }
        input.focus();
        return;
      }
      if (msg) {
        msg.textContent = '';
        msg.className = 'field-msg';
      }
      if (!storageSet(STORAGE_KEY_DB, result.url)) {
        toast('브라우저 저장소를 쓸 수 없어 이번 방문에만 연결할게요.');
      }
      state.fbUrl = result.url;
      input.value = result.url;
      enterConnectedMode();
      toast('Firebase 주소를 저장하고 연결을 시작했어요.');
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
    fbDisconnectBtn.addEventListener('click', async () => {
      if (!confirm('저장된 Firebase 주소를 지우고 데모 모드로 돌아갈까요?')) return;
      storageRemove(STORAGE_KEY_DB);
      state.fbUrl = '';
      await disconnectFirebase();
      const input = $('#fbUrlInput');
      if (input) input.value = '';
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
  if (state.mode !== 'connected' || !fb.db || !fb.mods) {
    toast('먼저 연동 설정에서 Firebase를 연결해 주세요.');
    setActiveTab('settings');
    return false;
  }
  if (state.conn === 'error') {
    toast('Firebase 연결에 문제가 있어요. 연동 설정을 확인해 주세요.');
    setActiveTab('settings');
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

// `?db=...` 쿼리로 Firebase DB 주소를 전달받으면 localStorage에 저장하고 주소창을 정리한다.
// (공개 저장소 코드에는 DB 주소를 하드코딩하지 않는다.)
function takeDbFromQuery() {
  let params;
  try {
    params = new URLSearchParams(location.search);
  } catch (_err) {
    return { found: false, url: '' };
  }
  if (!params.has('db')) return { found: false, url: '' };

  const raw = params.get('db') || '';
  params.delete('db');
  const query = params.toString();
  const clean = `${location.pathname}${query ? `?${query}` : ''}${location.hash || ''}`;
  try { history.replaceState(null, '', clean); } catch (_err) { /* ignore */ }

  const checked = normalizeDbUrl(raw);
  return { found: true, url: checked.ok ? checked.url : '', error: checked.ok ? '' : checked.error };
}

function init() {
  const todayLabel = $('#todayLabel');
  if (todayLabel) todayLabel.textContent = dayFmt.format(new Date());

  bindEvents();

  const queryDb = takeDbFromQuery();
  let storedUrl = storageGet(STORAGE_KEY_DB);
  let usedQueryDb = false;
  if (queryDb.found && queryDb.url) {
    storedUrl = queryDb.url;
    usedQueryDb = true;
    storageSet(STORAGE_KEY_DB, queryDb.url);
  }
  const savedInput = $('#fbUrlInput');

  if (storedUrl) {
    const checked = normalizeDbUrl(storedUrl);
    if (checked.ok) {
      state.fbUrl = checked.url;
      if (savedInput) savedInput.value = checked.url;
      state.mode = 'connected';
      resetConn();
      setActiveTab(initialTabFromHash(), { updateHash: false });
      updateModeUi();
      renderAll();
      applyConn('connecting');
      connectFirebase(state.fbUrl);
      if (usedQueryDb) toast('전달받은 Firebase 주소를 저장하고 연결을 시작했어요.');
    } else {
      storageRemove(STORAGE_KEY_DB);
      setActiveTab(initialTabFromHash(), { updateHash: false });
      enterDemoMode();
    }
  } else {
    setActiveTab(initialTabFromHash(), { updateHash: false });
    enterDemoMode();
  }

  updateClaudeKeyUi();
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
