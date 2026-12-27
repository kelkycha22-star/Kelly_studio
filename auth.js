/* Kelly 스튜디오 — Firebase Authentication (이메일/비밀번호) REST 클라이언트 (v25)
 *
 * - 외부 Firebase SDK 없이 Identity Toolkit REST만 쓴다.
 *   로그인:  POST https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=<Web API Key>
 *   갱신:    POST https://securetoken.googleapis.com/v1/token?key=<Web API Key>  (grant_type=refresh_token)
 * - idToken·refreshToken은 이 브라우저의 localStorage에만 저장한다(이메일·비밀번호는 저장하지 않는다).
 * - idToken 만료 5분 전부터 갱신하고, 401 응답이 오면 refresh_token으로 한 번 갱신해 재시도한다.
 */

export const STORAGE_KEY_AUTH = 'kellyStudio.auth';
export const TOKEN_MARGIN_MS = 5 * 60 * 1000; // 만료 5분 전에 미리 갱신

const IDENTITY_SIGNIN_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword';
const SECURETOKEN_URL = 'https://securetoken.googleapis.com/v1/token';

export class AuthError extends Error {
  constructor(message, code = '') {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

export function loginErrorMessage(raw, status) {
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

export function createAuthClient(options = {}) {
  const getApiKey = typeof options.getApiKey === 'function' ? options.getApiKey : () => '';
  const storageGet = typeof options.storageGet === 'function' ? options.storageGet : () => null;
  const storageSet = typeof options.storageSet === 'function' ? options.storageSet : () => false;
  const storageRemove = typeof options.storageRemove === 'function' ? options.storageRemove : () => {};
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : (...args) => globalThis.fetch(...args);
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const onTokenRefreshed = typeof options.onTokenRefreshed === 'function' ? options.onTokenRefreshed : () => {};

  let session = { idToken: '', refreshToken: '', expiresAt: 0, email: '' };
  let refreshing = null;
  let lastRefreshFail = '';

  function load() {
    const raw = storageGet(STORAGE_KEY_AUTH);
    if (!raw) return false;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.idToken === 'string' && typeof parsed.refreshToken === 'string'
        && (parsed.idToken || parsed.refreshToken)) {
        session = {
          idToken: parsed.idToken,
          refreshToken: parsed.refreshToken,
          expiresAt: Number(parsed.expiresAt) || 0,
          email: typeof parsed.email === 'string' ? parsed.email : '',
        };
        return true;
      }
    } catch (_err) { /* ignore broken storage */ }
    return false;
  }

  function save() {
    storageSet(STORAGE_KEY_AUTH, JSON.stringify({
      idToken: session.idToken,
      refreshToken: session.refreshToken,
      expiresAt: session.expiresAt,
      email: session.email,
    }));
  }

  function clear() {
    session = { idToken: '', refreshToken: '', expiresAt: 0, email: '' };
    storageRemove(STORAGE_KEY_AUTH);
  }

  function hasSession() {
    return !!(session.idToken || session.refreshToken);
  }

  function tokenFresh() {
    return !!session.idToken && now() < session.expiresAt - TOKEN_MARGIN_MS;
  }

  async function identityPost(url, body, contentType = 'application/json') {
    let res;
    try {
      res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': contentType }, body });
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

  async function signIn(email, password) {
    const apiKey = getApiKey();
    if (!apiKey) {
      throw new AuthError('Firebase Web API Key가 저장되어 있지 않아요. 연동 설정에서 먼저 입력해 주세요.', 'NO_KEY');
    }
    const data = await identityPost(
      `${IDENTITY_SIGNIN_URL}?key=${encodeURIComponent(apiKey)}`,
      JSON.stringify({ email, password, returnSecureToken: true }),
    );
    if (!data.idToken || !data.refreshToken) {
      throw new AuthError('로그인 응답에 토큰이 없어요. 잠시 후 다시 시도해 주세요.', 'NO_TOKEN');
    }
    const expiresIn = Number(data.expiresIn) || 3600;
    session = {
      idToken: data.idToken,
      refreshToken: data.refreshToken,
      expiresAt: now() + expiresIn * 1000,
      email: typeof data.email === 'string' && data.email ? data.email : email,
    };
    save();
    lastRefreshFail = '';
    return { email: session.email, expiresAt: session.expiresAt };
  }

  /** refresh_token으로 idToken을 갱신한다. 성공하면 true. */
  async function refresh(force = false) {
    if (refreshing) return refreshing;
    if (!force && tokenFresh()) return true;
    const apiKey = getApiKey();
    if (!apiKey) { lastRefreshFail = 'config'; return false; }
    if (!session.refreshToken) { lastRefreshFail = 'auth'; return false; }

    refreshing = (async () => {
      lastRefreshFail = '';
      let res;
      try {
        res = await fetchImpl(`${SECURETOKEN_URL}?key=${encodeURIComponent(apiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: session.refreshToken }).toString(),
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
      session = {
        idToken,
        refreshToken: data.refresh_token || data.refreshToken || session.refreshToken,
        expiresAt: now() + expiresIn * 1000,
        email: session.email,
      };
      save();
      try { onTokenRefreshed(); } catch (_err) { /* ignore listener errors */ }
      return true;
    })();

    try {
      return await refreshing;
    } finally {
      refreshing = null;
    }
  }

  /** 절대 URL에 `auth=<idToken>` 쿼리를 붙인다. */
  function withAuth(url) {
    const target = new URL(url);
    if (session.idToken) target.searchParams.set('auth', session.idToken);
    return target.toString();
  }

  return {
    load,
    save,
    clear,
    hasSession,
    tokenFresh,
    signIn,
    refresh,
    withAuth,
    get idToken() { return session.idToken; },
    get refreshToken() { return session.refreshToken; },
    get expiresAt() { return session.expiresAt; },
    get email() { return session.email; },
    get lastRefreshFail() { return lastRefreshFail; },
  };
}
