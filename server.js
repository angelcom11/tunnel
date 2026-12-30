'use strict';
/* 🚇 터널관리 웹 서비스 — Express + MySQL (굴착관리도와 따로 도는 독립 프로그램, DB·설정·계정 따로)
   - 현장(site)별 도면·측량·선형 (도면 서비스 tunnel-conv)
   - 역할: admin(전체 관리자) / pmanager(공사 관리자) / manager(현장 관리자) / worker(보기·올리기)
   - 🔗 굴착관리 연동: 굴착관리도의 읽기 전용 창구(전용 키)에서 방향·누계 굴진만 주기적으로 가져와 이 DB(exc_link)에 저장 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const compression = require('compression');
const APP_ERRS = [], APP_T0 = Date.now();   // 🩺 상태판: 최근 서버 오류
{ const ce = console.error.bind(console); console.error = (...a) => { APP_ERRS.push({ t: Date.now() / 1000, msg: a.map(x => x instanceof Error ? x.message : String(x)).join(' ').slice(0, 300) }); APP_ERRS.splice(0, APP_ERRS.length - 30); ce(...a); }; }
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const bcrypt = require('bcryptjs');
const { pool, dbConfig, migrate, tx, syncSiteNames } = require('./db');
const EXC = require('./exc');

const env = process.env;
const PORT = +env.PORT || 3000;
if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
  console.error('SESSION_SECRET(32자 이상) 환경 변수가 필요합니다.'); process.exit(1);
}

/* ------------------------------------------------------------------ 공통 유틸 */
const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const dec = v => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) < 1e9 ? n : null;
};
const out = v => (v == null ? '' : v);           // DB NULL → 화면 빈칸
const isDate = s => RE_DATE.test(s) && !isNaN(Date.parse(s));
const ip = req => (req.ip || '').slice(0, 45);
const genPassword = () => crypto.randomBytes(9).toString('base64url');   // 12자

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function audit(req, action, detail = '', siteId, who) {
  const u = who || req.user || {};
  try {
    await pool.query('INSERT INTO audit_log (site_id, user_id, username, action, detail, ip) VALUES (?,?,?,?,?,?)',
      [siteId ?? req.siteId ?? null, u.id ?? null, u.username ?? '', action, String(detail).slice(0, 1000), ip(req)]);
  } catch (e) { console.error('audit 실패', e.message); }
}

/* ------------------------------------------------------------------ 앱 */
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin',
    // 다른 사이트가 이 화면을 품거나(<iframe>), <base>·<object>·다른 곳으로 폼을 보내는 것을 막음 (지도 그림·스크립트 출처는 그대로)
    'Content-Security-Policy': "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'", 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)' });
  next();
});
// 글자 응답(화면·JS·JSON) gzip 압축 — 지도 그림 중계(/api/tile)는 그대로, 도면 서비스 중계(/api/tunnel)는 JSON 답(선형 모델·목록 — 수백 KB)만 압축하고 조각 올리기·zip·DXF·원본은 그대로 흘려보냄
const isJson = res => /^application\/json/i.test(String(res.getHeader('Content-Type') || ''));
app.use(compression({ threshold: 1024, filter: (req, res) => /^\/api\/(tile|render)(\/|$)/.test(req.path) ? false
  : /^\/api\/tunnel(\/|$)/.test(req.path) ? isJson(res) && compression.filter(req, res) : compression.filter(req, res) }));
app.use(express.json({ limit: '8mb' }));

const store = new MySQLStore({ ...dbConfig, createDatabaseTable: true, clearExpired: true,
  checkExpirationInterval: 15 * 60e3, schema: { tableName: 'sessions' } });
app.use(session({
  name: 'tun.sid', secret: env.SESSION_SECRET, store, resave: false, saveUninitialized: false, rolling: true,
  cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 12 * 3600e3 },
}));

// CSRF 방어: 상태를 바꾸는 API 요청은 fetch 전용 헤더를 요구 (폼 위조 요청 차단)
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'fetch') return res.status(403).json({ error: '잘못된 요청입니다.' });
  next();
});

const APP_VERSION = require('./package.json').version;
app.get('/healthz', wrap(async (req, res) => { await pool.query('SELECT 1'); res.set('Access-Control-Allow-Origin', '*'); res.json({ ok: true, version: APP_VERSION }); }));   // 📲 앱 껍데기가 서버 주소를 확인 (버전만 — 다른 자료는 없음)
app.get('/api/version', (req, res) => res.json({ version: APP_VERSION }));

/* ------------------------------------------------------------------ 인증 */
// 전체 관리자·공사 관리자는 현장을 골라서 들어감 (공사 관리자는 자기 공사의 현장만)
const pickSite = u => u.role === 'admin' || u.role === 'pmanager';
async function currentUser(req) {
  if (!req.session.uid) return null;
  const [r] = await pool.query(
    `SELECT u.id, u.site_id, u.project_id, u.username, u.display_name, u.role, u.is_active, u.approved, u.must_change_pw, s.is_active AS site_active, pj.is_active AS project_active
       FROM users u LEFT JOIN sites s ON s.id = u.site_id LEFT JOIN projects pj ON pj.id = u.project_id WHERE u.id = ?`, [req.session.uid]);
  const u = r[0];
  if (!u || !u.is_active || !u.approved || (u.site_id && !u.site_active)) return null;
  if (u.role === 'pmanager' && (!u.project_id || !u.project_active)) return null;   // 공사 관리자: 소속 공사가 없거나 중지되면 로그인 불가   // 승인 대기 계정은 어떤 API도 못 씀
  return u;
}
// roles: 허용 역할 목록 / opts.allowPwChange: 비밀번호 변경 전이라도 허용
const auth = (roles, opts = {}) => wrap(async (req, res, next) => {
  const u = await currentUser(req);
  if (!u) throw new HttpError(401, '로그인이 필요합니다.');
  req.user = u;
  if (u.must_change_pw && !opts.allowPwChange) throw new HttpError(403, '비밀번호를 먼저 변경하세요.', { mustChangePassword: true });
  if (roles && !roles.includes(u.role)) throw new HttpError(403, '권한이 없습니다.');
  next();
});
// 작업 대상 현장: 일반 사용자는 소속 현장, 전체 관리자는 선택한 현장
const needSite = wrap(async (req, res, next) => {
  const sid = pickSite(req.user) ? req.session.siteId : req.user.site_id;
  if (!sid) throw new HttpError(409, '현장을 먼저 선택하세요.', { needSite: true });
  const [[site]] = await pool.query('SELECT id, project_id, code, name, is_active FROM sites WHERE id = ?', [sid]);
  if (!site || (req.user.role === 'pmanager' && site.project_id !== req.user.project_id)) { delete req.session.siteId; throw new HttpError(409, '현장을 찾을 수 없습니다.', { needSite: true }); }
  req.siteId = site.id; req.site = site;
  next();
});

// 터널관리 지도: 카카오 지도 조각은 CORS 머리글이 없어 3D(WebGL) 텍스처로 못 씀 → 이 서버가 받아서 넘김. 레이어·숫자만 받아 다른 주소로는 못 감
const KAKAO_TILE = { map_skyview: (L, y, x) => `map_skyview/L${L}/${y}/${x}.jpg?v=160114`, map_hybrid: (L, y, x) => `map_hybrid/2106wof/L${L}/${y}/${x}.png`, map_2d: (L, y, x) => `map_2d/2106wof/L${L}/${y}/${x}.png` };
app.get('/api/tile/kakao/:lay/:L/:y/:x', auth(), wrap(async (req, res) => {
  const { lay, L, y, x } = req.params;
  if (!KAKAO_TILE[lay] || !/^([1-9]|1[0-4])$/.test(L) || !/^\d{1,6}$/.test(y) || !/^\d{1,6}$/.test(x)) throw new HttpError(400, '잘못된 지도 조각입니다.');
  const r = await fetch(`https://map${(+x + +y) % 4}.daumcdn.net/${KAKAO_TILE[lay](L, y, x)}`, { headers: { Referer: 'https://map.kakao.com/' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) return res.status(r.status === 404 ? 404 : 502).end();
  res.set('Content-Type', r.headers.get('content-type') || 'image/png'); res.set('Cache-Control', 'private, max-age=604800');
  res.send(Buffer.from(await r.arrayBuffer()));
}));

// 터널관리 도면 서비스(tunnel-conv: DWG→DXF 변환·선형 추출)로 넘김 — 로그인한 사용자만, 현장마다 따로.
// 현장·사용자는 여기서 머리글로 붙임(tunnel-conv는 포트를 밖으로 열지 않아 이 머리글은 이 서버만 붙일 수 있음). 본문은 그대로 흘려보냄(큰 파일은 조각으로 옴)
const TUNNEL_CONV = process.env.TUNNEL_CONV_URL || 'http://tunnel-conv:8790';
app.use('/api/tunnel', auth(), needSite, async (req, res) => {
  const u = new URL(req.url, TUNNEL_CONV);
  const h = { 'content-type': req.get('content-type') || 'application/octet-stream',
    'x-site-id': String(req.siteId), 'x-user-id': String(req.user.id), 'x-user-role': req.user.role,
    'x-user-name': encodeURIComponent(req.user.display_name || req.user.username) };
  const pj = String(req.get('x-project') || '').toLowerCase(); if (/^[0-9a-f]{8}$/.test(pj)) h['x-project'] = pj;   // 터널관리 프로젝트(현장 안 도면 폴더)
  if (req.get('if-none-match') && req.method === 'GET' && (u.pathname === '/model' || u.pathname === '/dem/bin')) h['if-none-match'] = req.get('if-none-match');   // ⚡ 선형 모델은 바뀌었을 때만 다시 받음
  if (u.pathname === '/dem/vworld') { const c = await vwGet(); if (c.key) { h['x-vw-key'] = c.key; h['x-vw-domain'] = c.domain || ''; } }   // 브이월드 DEM API — 키는 도면 서비스(내부)로만
  const json = req._body ? Buffer.from(JSON.stringify(req.body || {})) : null;   // express.json 이 이미 읽은 본문
  if (json) h['content-length'] = json.length; else if (req.get('content-length')) h['content-length'] = req.get('content-length');
  const up = require('http').request(u, { method: req.method, headers: h, timeout: 30 * 60e3 }, r => {
    const out = { 'content-type': r.headers['content-type'] || 'application/json', 'cache-control': r.headers.etag ? 'private, no-cache' : 'no-store' };
    ['content-length', 'content-disposition', 'etag', 'content-encoding'].forEach(k => { if (r.headers[k]) out[k] = r.headers[k]; });
    if (/^image\/(svg\+xml|png|jpeg)$/.test(r.headers['content-type'] || '') && r.headers['cache-control']) out['cache-control'] = r.headers['cache-control'];   // 🖼️ 도면 그림은 브라우저가 보관
    if (r.headers.etag) out.vary = 'X-Project, Cookie';
    res.writeHead(r.statusCode, out); r.pipe(res);
    // 올리기·지우기·추출은 감사 기록
    const path = u.pathname, act = req.method === 'POST' && path === '/files' ? 'tunnel_upload' : req.method === 'DELETE' && path === '/files' ? 'tunnel_delete_all' : req.method === 'DELETE' && /^\/files\/[^/]+$/.test(path) ? 'tunnel_delete'
      : req.method === 'POST' && /\/pick$/.test(path) ? 'tunnel_pick' : req.method === 'POST' && path === '/extract' ? 'tunnel_extract' : req.method === 'POST' && path === '/convert' ? 'tunnel_convert'
      : req.method === 'POST' && path === '/survey' ? 'tunnel_survey_add' : req.method === 'DELETE' && /^\/survey\/[^/]+$/.test(path) ? 'tunnel_survey_delete'
      : req.method === 'POST' && path === '/projects' ? 'tunnel_project_add' : req.method === 'DELETE' && /^\/projects\/[^/]+$/.test(path) ? 'tunnel_project_delete'
      : req.method === 'POST' && /^\/dem(\/build|\/vworld)?$/.test(path) ? 'tunnel_dem_add' : req.method === 'DELETE' && path === '/dem' ? 'tunnel_dem_delete' : req.method === 'PUT' && path === '/extra' ? 'tunnel_extra'
      : req.method === 'POST' && path === '/frames/up' ? 'tunnel_frame_add' : req.method === 'DELETE' && path === '/frames' ? 'tunnel_frame_delete' : '';
    if (act && r.statusCode < 300) audit(req, act, act === 'tunnel_upload' ? `${str(req.body?.name, 200)} (${Math.round((+req.body?.size || 0) / 1048576)}MB)${h['x-project'] ? ' · 프로젝트 ' + h['x-project'] : ''}` : act === 'tunnel_project_add' ? str(req.body?.name, 100) : act === 'tunnel_survey_add' || act === 'tunnel_frame_add' ? String(u.searchParams.get('name') || '').slice(0, 200) : path, req.siteId);
  });
  up.on('error', e => { if (!res.headersSent) res.status(502).json({ error: '도면 서비스에 연결하지 못했습니다: ' + e.code }); else res.end(); });
  if (json) up.end(json); else req.pipe(up);
});

// 🖥️ 서버 그래픽 카드 렌더링(tunnel-render): 로그인한 사용자만. 세션을 만들 때 이 사용자의 쿠키를 넘겨 같은 사용자로 화면을 엶
// (tunnel-render 는 밖으로 포트를 열지 않음) · 화면 영상(MJPEG)은 압축·버퍼 없이 그대로 흘려보냄
const TUNNEL_RENDER = process.env.TUNNEL_RENDER_URL || 'http://tunnel-render:8791';
app.use('/api/render', auth(), (req, res) => {
  const u = new URL(req.url, TUNNEL_RENDER), path = u.pathname;
  if (!/^\/(status|session(\/[0-9a-f]{24}(\/(stream|input|state|info))?)?)$/.test(path)) return res.status(404).json({ error: '없는 주소입니다.' });
  let body = req._body ? req.body || {} : null;
  if (req.method === 'POST' && path === '/session') body = { ...(body || {}), cookie: req.get('cookie') || '', user: req.user.display_name || req.user.username, uid: String(req.user.id) };
  const data = body ? Buffer.from(JSON.stringify(body)) : null;
  const up = require('http').request(u, { method: req.method, headers: { 'content-type': 'application/json', 'x-user-id': String(req.user.id), ...(data ? { 'content-length': data.length } : {}) }, timeout: path.endsWith('/stream') ? 0 : 60e3 }, r => {
    const out = { 'content-type': r.headers['content-type'] || 'application/json', 'cache-control': 'no-store', 'x-accel-buffering': 'no' };
    if (r.headers['content-length']) out['content-length'] = r.headers['content-length'];
    res.writeHead(r.statusCode, out); r.pipe(res);
    if (req.method === 'POST' && path === '/session' && r.statusCode < 300) audit(req, 'tunnel_render', '🖥️ 서버 그래픽 카드로 보기', req.siteId);
  });
  up.on('error', e => { if (!res.headersSent) res.status(502).json({ error: '서버 렌더링 서비스에 연결하지 못했습니다 (' + e.code + ') — 이 기기 그래픽 카드로 보세요.' }); else res.end(); });
  req.on('close', () => { if (path.endsWith('/stream')) up.destroy(); });
  if (data) up.end(data); else up.end();
});

// 로그인 시도 제한: 같은 IP+아이디 15분에 10회 실패 시 잠금
const fails = new Map();
const failKey = (req, u) => `${ip(req)}|${String(u).toLowerCase()}`;
function checkLock(key) {
  const f = fails.get(key);
  if (f && f.n >= 10 && Date.now() - f.t < 15 * 60e3) throw new HttpError(429, '로그인 실패가 많습니다. 15분 후 다시 시도하세요.');
}
function addFail(key) {
  const f = fails.get(key), n = f && Date.now() - f.t < 15 * 60e3 ? { n: f.n + 1, t: f.t } : { n: 1, t: Date.now() };
  fails.set(key, n);
  if (n.n === 10) { const [who, ...rest] = key.split('|').reverse(); notify('lock', `아이디: ${who}\nIP: ${rest.reverse().join('|')}\n15분 동안 로그인이 막혔습니다.`); }
}

app.post('/api/login', wrap(async (req, res) => {
  const username = str(req.body.username, 40), password = String(req.body.password ?? '');
  if (!username || !password) throw new HttpError(400, '아이디와 비밀번호를 입력하세요.');
  const key = failKey(req, username); checkLock(key);
  const [r] = await pool.query(
    `SELECT u.*, s.is_active AS site_active, s.name AS site_name FROM users u LEFT JOIN sites s ON s.id = u.site_id WHERE u.username = ?`, [username]);
  const u = r[0];
  const ok = u && await bcrypt.compare(password, u.password_hash);
  if (!ok) { addFail(key); await audit(req, 'login_fail', '', u?.site_id ?? null, { username }); throw new HttpError(401, '아이디 또는 비밀번호가 올바르지 않습니다.'); }
  if (!u.approved) { fails.delete(key); await audit(req, 'login_pending', '', u.site_id, { username }); throw new HttpError(403, '관리자 승인 후 사용 가능합니다.', { pending: true }); }
  if (!u.is_active) throw new HttpError(403, '사용이 중지된 계정입니다.');
  if (u.site_id && !u.site_active) throw new HttpError(403, '사용이 중지된 현장입니다.');
  fails.delete(key);
  await new Promise((ok2, no) => req.session.regenerate(e => e ? no(e) : ok2()));
  req.session.uid = u.id;
  await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [u.id]);
  req.user = u; await audit(req, 'login', '', u.site_id);
  res.json({ ok: true, role: u.role, mustChangePassword: !!u.must_change_pw });
}));

/* ------------------------------------------------------------------ 텔레그램 알림 (설정: 현장·사용자 관리) */
const TG_EVENTS = { register: '직원 등록(승인 대기)', approve: '직원 승인', lock: '로그인 실패 잠금' };
const TG_EV_DEFAULT = { register: true, approve: false, lock: true };
const TG_DEFAULT = { enabled: false, token: '', recipients: [] };   // recipients: [{ name, chatId, enabled, events }] — 한 봇으로 여러 사람·그룹에 보냄
const RE_CHAT = /^(-?\d{1,20}|@[A-Za-z0-9_]{4,40})$/;
// 텔레그램 서버는 응답이 느린 경우가 있어 Node 기본 연결 시도 시간(250ms)으로는 ETIMEDOUT이 남 → 2초로 늘림
require('net').setDefaultAutoSelectFamilyAttemptTimeout(2000);
let tgCache = null, tgCacheAt = 0;
async function tgConfig(fresh) {
  if (!fresh && tgCache && Date.now() - tgCacheAt < 30e3) return tgCache;
  const [[r]] = await pool.query("SELECT v FROM app_settings WHERE k = 'telegram'");
  let c = {}; try { c = r ? JSON.parse(r.v) : {}; } catch { c = {}; }
  // 예전 설정(받는 곳 1개: chatId·events)은 받는 사람 목록으로 옮김
  let rc = Array.isArray(c.recipients) ? c.recipients : (c.chatId ? [{ name: '기본', chatId: c.chatId, enabled: true, events: c.events }] : []);
  rc = rc.map(x => ({ name: String(x.name || ''), chatId: String(x.chatId || ''), enabled: x.enabled !== false, events: { ...TG_EV_DEFAULT, ...(x.events || {}) } }));
  tgCache = { enabled: !!c.enabled, token: c.token || '', recipients: rc }; tgCacheAt = Date.now();
  return tgCache;
}
async function tgSend(token, chatId, text, retry = 1) {
  try { return await tgSendOnce(token, chatId, text); }
  catch (e) { if (retry > 0 && e.network) return tgSend(token, chatId, text, retry - 1); throw e; }   // 연결 오류는 한 번 더 시도
}
async function tgSendOnce(token, chatId, text) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 10000);
  try {
    let r;
    try { r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }) }); }
    catch (e) { throw Object.assign(new Error('텔레그램 서버에 연결하지 못했습니다 (' + (e.cause?.code || e.name) + ')'), { network: true }); }
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.description || `HTTP ${r.status}`);
    return j;
  } finally { clearTimeout(t); }
}
// 알림은 실패해도 원래 작업(등록·승인 등)을 막지 않음 — 로그만 남김
function notify(event, text) {
  tgConfig().then(c => {
    if (!c.enabled || !c.token) return;
    const to = c.recipients.filter(x => x.enabled && x.events[event] && x.chatId);
    return Promise.allSettled(to.map(x => tgSend(c.token, x.chatId, `🚇 터널관리 · ${TG_EVENTS[event]}\n${text}`)))
      .then(rs => rs.forEach((r, i) => { if (r.status === 'rejected') console.error(`텔레그램 알림 실패 (${to[i].name || to[i].chatId}):`, r.reason.message); }));
  }).catch(e => console.error('텔레그램 알림 실패:', e.message));
}
const tgPublic = c => ({ enabled: !!c.enabled, recipients: c.recipients, tokenSet: !!c.token, tokenHint: c.token ? '…' + c.token.slice(-4) : '', eventNames: TG_EVENTS });

/* 직원 등록 (로그인 화면, 로그인 없이) — 작업자 계정을 '승인 대기'로 만들고 임시 비밀번호를 돌려줌. 아이디 = 전화번호 숫자 */
app.get('/api/public/sites', wrap(async (req, res) => {
  const [r] = await pool.query(`SELECT s.id, s.name, p.name AS projectName, s.part_name AS partName FROM sites s JOIN projects p ON p.id = s.project_id
    WHERE s.is_active = 1 AND p.is_active = 1 ORDER BY p.name, s.part_name`);
  res.json({ sites: r });
}));
const regHits = new Map();   // 같은 IP 1시간에 5건까지
app.post('/api/register', wrap(async (req, res) => {
  const k = ip(req), h = (regHits.get(k) || []).filter(t => Date.now() - t < 3600e3);
  if (h.length >= 5) throw new HttpError(429, '등록 요청이 많습니다. 1시간 후 다시 시도하세요.');
  const b = req.body || {};
  const name = str(b.name, 60), phone = String(b.phone ?? '').replace(/\D/g, '').slice(0, 20), email = str(b.email, 120), siteId = +b.siteId || 0;
  if (!name) throw new HttpError(400, '이름을 입력하세요.');
  if (!/^0\d{8,10}$/.test(phone)) throw new HttpError(400, '전화번호를 숫자로 정확히 입력하세요. (예: 010-1234-5678)');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'E-mail 형식이 올바르지 않습니다.');
  const [[site]] = await pool.query('SELECT s.id, s.name FROM sites s JOIN projects p ON p.id = s.project_id WHERE s.id = ? AND s.is_active = 1 AND p.is_active = 1', [siteId]);
  if (!site) throw new HttpError(400, '공사명과 현장명을 선택하세요.');
  const [[pend]] = await pool.query('SELECT COUNT(*) n FROM users WHERE approved = 0');
  if (pend.n >= 200) throw new HttpError(429, '승인 대기 중인 등록이 너무 많습니다. 관리자에게 문의하세요.');
  const temp = genPassword(), phoneFmt = phone.replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
  try {
    await pool.query(`INSERT INTO users (site_id, username, password_hash, display_name, phone, email, role, is_active, approved, must_change_pw)
      VALUES (?,?,?,?,?,?,'worker',1,0,1)`, [site.id, phone, await bcrypt.hash(temp, 11), name, phoneFmt, email]);
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, '이미 등록된 전화번호입니다. 관리자에게 문의하세요.'); throw e; }
  h.push(Date.now()); regHits.set(k, h);
  await audit(req, 'register', `${name} · ${phoneFmt} · ${site.name}`, site.id, { username: phone });
  notify('register', `이름: ${name}\n전화: ${phoneFmt}\nE-mail: ${email}\n현장: ${site.name}\n→ 공사·사용자 관리에서 승인하세요.`);
  res.json({ ok: true, username: phone, tempPassword: temp, siteName: site.name });
}));

app.post('/api/logout', (req, res) => { req.session.destroy(() => { res.clearCookie('tun.sid'); res.json({ ok: true }); }); });

app.get('/api/me', auth(null, { allowPwChange: true }), wrap(async (req, res) => {
  const u = req.user;
  const sid = pickSite(u) ? req.session.siteId : u.site_id;
  let site = null;
  if (sid) [[site]] = await pool.query('SELECT s.id, s.code, s.name, p.name AS projectName, s.part_name AS partName FROM sites s LEFT JOIN projects p ON p.id = s.project_id WHERE s.id = ?', [sid]);
  let project = null;
  if (u.project_id) [[project]] = await pool.query('SELECT id, name FROM projects WHERE id = ?', [u.project_id]);
  res.json({ user: { id: u.id, username: u.username, displayName: u.display_name, role: u.role, mustChangePassword: !!u.must_change_pw, project: project || null }, site: site || null });
}));

app.post('/api/password', auth(null, { allowPwChange: true }), wrap(async (req, res) => {
  const cur = String(req.body.current ?? ''), next = String(req.body.next ?? '');
  if (next.length < 8) throw new HttpError(400, '새 비밀번호는 8자 이상이어야 합니다.');
  if (next === cur) throw new HttpError(400, '현재 비밀번호와 다른 비밀번호를 사용하세요.');
  const [[row]] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!await bcrypt.compare(cur, row.password_hash)) throw new HttpError(400, '현재 비밀번호가 올바르지 않습니다.');
  await pool.query('UPDATE users SET password_hash = ?, must_change_pw = 0 WHERE id = ?', [await bcrypt.hash(next, 11), req.user.id]);
  await audit(req, 'password_change', '', req.user.site_id);
  res.json({ ok: true });
}));


/* ------------------------------------------------------------------ 관리자 */
const admin = auth(['admin']);
// 공사 관리자도 쓰는 관리 API — 자기 공사(project_id)에 속한 현장·사용자만 보이고 바꿀 수 있음
const staff = auth(['admin', 'pmanager']);
const PM = req => req.user.role === 'pmanager' ? req.user.project_id : null;
async function siteInScope(req, siteId) {
  if (!PM(req)) return;
  const [[s]] = await pool.query('SELECT 1 AS ok FROM sites WHERE id = ? AND project_id = ?', [siteId, PM(req)]);
  if (!s) throw new HttpError(403, '이 공사에 속한 현장만 관리할 수 있습니다.');
}
async function userInScope(req, uid) {
  if (!PM(req)) return;
  const [[u]] = await pool.query('SELECT u.role FROM users u JOIN sites s ON s.id = u.site_id WHERE u.id = ? AND s.project_id = ?', [uid, PM(req)]);
  if (!u || !['manager', 'worker'].includes(u.role)) throw new HttpError(403, '이 공사 현장의 현장 관리자·작업자만 관리할 수 있습니다.');
}
const RE_CODE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const RE_USER = /^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/;
const ROLES = ['admin', 'pmanager', 'manager', 'worker'];

app.get('/api/admin/sites', staff, wrap(async (req, res) => {
  const pm = PM(req);
  const [r] = await pool.query(`SELECT s.id, s.code, s.name, s.project_id, p.name AS project_name, s.part_name, s.is_active, s.created_at,
      (SELECT COUNT(*) FROM users u WHERE u.site_id = s.id) AS users,
      (SELECT x.exec_code FROM exc_link x WHERE x.site_id = s.id) AS exc_code,
      (SELECT x.fetched_at FROM exc_link x WHERE x.site_id = s.id) AS exc_at
    FROM sites s LEFT JOIN projects p ON p.id = s.project_id ${pm ? 'WHERE s.project_id = ?' : ''} ORDER BY p.name, s.part_name, s.id`, pm ? [pm] : []);
  const [pr] = await pool.query(`SELECT p.id, p.name, p.is_active, (SELECT COUNT(*) FROM sites s WHERE s.project_id = p.id) AS parts FROM projects p ${pm ? 'WHERE p.id = ?' : ''} ORDER BY p.name`, pm ? [pm] : []);
  res.json({ sites: r, projects: pr, currentSiteId: req.session.siteId || null });
}));
/* 공사명 */
async function projectId(b) {
  const id = +b.projectId || 0;
  if (!id) throw new HttpError(400, '공사명을 고르세요.');
  const [[p]] = await pool.query('SELECT id FROM projects WHERE id = ?', [id]);
  if (!p) throw new HttpError(404, '공사명이 없습니다.');
  return id;
}
app.post('/api/admin/projects', admin, wrap(async (req, res) => {
  const name = str(req.body.name, 200);
  if (!name) throw new HttpError(400, '공사명을 입력하세요.');
  try {
    const [r] = await pool.query('INSERT INTO projects (name) VALUES (?)', [name]);
    await audit(req, 'project_create', name, null);
    res.json({ ok: true, id: r.insertId });
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, '이미 있는 공사명입니다.'); throw e; }
}));
app.put('/api/admin/projects/:id', admin, wrap(async (req, res) => {
  const id = +req.params.id, name = str(req.body.name, 200);
  if (!name) throw new HttpError(400, '공사명을 입력하세요.');
  try {
    await tx(async c => {
      const [r] = await c.query('UPDATE projects SET name = ?, is_active = ? WHERE id = ?', [name, req.body.isActive === false ? 0 : 1, id]);
      if (!r.affectedRows) throw new HttpError(404, '공사명이 없습니다.');
      const [ss] = await c.query('SELECT id FROM sites WHERE project_id = ?', [id]);
      for (const s of ss) await syncSiteNames(c, s.id);   // 현장들의 표시 이름도 함께 바뀜
    });
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, '이미 있는 공사명입니다.'); throw e; }
  await audit(req, 'project_update', `${name} active=${req.body.isActive === false ? 0 : 1}`, null);
  res.json({ ok: true });
}));
app.delete('/api/admin/projects/:id', admin, wrap(async (req, res) => {
  const id = +req.params.id;
  const [[p]] = await pool.query('SELECT name, (SELECT COUNT(*) FROM sites s WHERE s.project_id = projects.id) AS n FROM projects WHERE id = ?', [id]);
  if (!p) throw new HttpError(404, '공사명이 없습니다.');
  if (p.n) throw new HttpError(400, `이 공사명에 현장이 ${p.n}개 있습니다. 현장을 먼저 다른 공사명으로 옮기거나 삭제하세요.`);
  await pool.query('DELETE FROM projects WHERE id = ?', [id]);
  await audit(req, 'project_delete', p.name, null);
  res.json({ ok: true });
}));
/* 현장 (공사명 아래) */
app.post('/api/admin/sites', admin, wrap(async (req, res) => {
  const code = str(req.body.code, 40).toLowerCase(), part = str(req.body.partName, 200);
  if (!RE_CODE.test(code)) throw new HttpError(400, '현장 코드는 영문 소문자/숫자/-/_ 2~40자입니다.');
  const pid = await projectId(req.body);
  if (!part) throw new HttpError(400, '현장명을 입력하세요.');
  try {
    const id = await tx(async c => {
      const [r] = await c.query('INSERT INTO sites (project_id, code, name, part_name) VALUES (?,?,?,?)', [pid, code, part, part]);
      await syncSiteNames(c, r.insertId);
      return r.insertId;
    });
    await audit(req, 'site_create', `${code} ${part}`, id);
    res.json({ ok: true, id });
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, '이미 있는 현장 코드입니다.'); throw e; }
}));
app.put('/api/admin/sites/:id', staff, wrap(async (req, res) => {
  const id = +req.params.id, part = str(req.body.partName, 200);
  await siteInScope(req, id);
  const pid = PM(req) || await projectId(req.body);   // 공사 관리자는 공사명을 바꿀 수 없음
  if (!part) throw new HttpError(400, '현장명을 입력하세요.');
  await tx(async c => {
    await c.query('UPDATE sites SET project_id = ?, part_name = ?, is_active = ? WHERE id = ?', [pid, part, req.body.isActive ? 1 : 0, id]);
    await syncSiteNames(c, id);   // 표시 이름 = 공사명 + 현장명
  });
  await audit(req, 'site_update', `${part} active=${req.body.isActive ? 1 : 0}`, id);
  res.json({ ok: true });
}));
app.delete('/api/admin/sites/:id', admin, wrap(async (req, res) => {
  const id = +req.params.id;
  const [[s]] = await pool.query('SELECT code FROM sites WHERE id = ?', [id]);
  if (!s) throw new HttpError(404, '현장이 없습니다.');
  if (req.body?.confirmCode !== s.code) throw new HttpError(400, '삭제하려면 현장 코드를 정확히 입력하세요.');
  await pool.query('DELETE FROM sites WHERE id = ?', [id]);     // 사용자·데이터는 FK CASCADE 로 함께 삭제
  if (req.session.siteId === id) delete req.session.siteId;
  await audit(req, 'site_delete', s.code, null);
  res.json({ ok: true });
}));
app.post('/api/admin/select-site', staff, wrap(async (req, res) => {
  const id = +req.body.siteId;
  await siteInScope(req, id);
  const [[s]] = await pool.query('SELECT id FROM sites WHERE id = ?', [id]);
  if (!s) throw new HttpError(404, '현장이 없습니다.');
  req.session.siteId = id;
  res.json({ ok: true });
}));

app.get('/api/admin/users', staff, wrap(async (req, res) => {
  const pm = PM(req);
  const [r] = await pool.query(`SELECT u.id, u.username, u.display_name, u.phone, u.email, u.role, u.site_id, s.name AS site_name, u.project_id, pj.name AS project_name, u.is_active, u.approved,
    u.must_change_pw, u.last_login_at, u.created_at FROM users u LEFT JOIN sites s ON s.id = u.site_id LEFT JOIN projects pj ON pj.id = u.project_id
    ${pm ? "WHERE s.project_id = ? AND u.role IN ('manager','worker')" : ''}
    ORDER BY u.approved, u.site_id IS NOT NULL, u.site_id, u.id`, pm ? [pm] : []);
  res.json({ users: r });
}));
async function checkUserBody(req, b) {
  const role = ROLES.includes(b.role) ? b.role : 'worker';
  if (PM(req) && !['manager', 'worker'].includes(role)) throw new HttpError(403, '공사 관리자는 현장 관리자·작업자만 지정할 수 있습니다.');
  const siteId = role === 'admin' || role === 'pmanager' ? null : (+b.siteId || null);
  const projectId = role === 'pmanager' ? (+b.projectId || null) : null;
  if ((role === 'manager' || role === 'worker') && !siteId) throw new HttpError(400, '현장 관리자/작업자는 현장을 지정해야 합니다.');
  if (role === 'pmanager' && !projectId) throw new HttpError(400, '공사 관리자는 공사명을 지정해야 합니다.');
  if (siteId) await siteInScope(req, siteId);
  return { role, siteId, projectId, displayName: str(b.displayName, 60) };
}
app.post('/api/admin/users', staff, wrap(async (req, res) => {
  const username = str(req.body.username, 40);
  if (!RE_USER.test(username)) throw new HttpError(400, '아이디는 영문/숫자/._- 3~40자입니다.');
  const { role, siteId, projectId, displayName } = await checkUserBody(req, req.body);
  const temp = genPassword();
  try {
    const [r] = await pool.query('INSERT INTO users (site_id, project_id, username, password_hash, display_name, role, must_change_pw) VALUES (?,?,?,?,?,?,1)',
      [siteId, projectId, username, await bcrypt.hash(temp, 11), displayName, role]);
    await audit(req, 'user_create', `${username} (${role})`, siteId);
    res.json({ ok: true, id: r.insertId, tempPassword: temp });
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, '이미 있는 아이디입니다.'); throw e; }
}));
app.put('/api/admin/users/:id', staff, wrap(async (req, res) => {
  const id = +req.params.id;
  await userInScope(req, id);
  const { role, siteId, projectId, displayName } = await checkUserBody(req, req.body);
  const active = req.body.isActive ? 1 : 0;
  const [[old]] = await pool.query('SELECT username FROM users WHERE id = ?', [id]);
  if (!old) throw new HttpError(404, '사용자가 없습니다.');
  const username = req.body.username == null ? old.username : str(req.body.username, 40);
  if (!RE_USER.test(username)) throw new HttpError(400, '아이디는 영문/숫자/._- 3~40자입니다.');
  if (id === req.user.id && (role !== req.user.role || !active)) throw new HttpError(400, '자기 자신의 관리자 권한/사용은 해제할 수 없습니다.');
  try {
    await pool.query('UPDATE users SET username = ?, display_name = ?, role = ?, site_id = ?, project_id = ?, is_active = ? WHERE id = ?', [username, displayName, role, siteId, projectId, active, id]);
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, '이미 있는 아이디입니다.'); throw e; }
  await audit(req, 'user_update', `id=${id} ${old.username !== username ? `아이디 ${old.username}→${username} ` : ''}${role} active=${active}`, siteId);
  res.json({ ok: true });
}));
// 관리자가 비밀번호를 직접 지정 (mustChange=true 면 다음 로그인 때 변경 요구)
app.post('/api/admin/users/:id/password', staff, wrap(async (req, res) => {
  const id = +req.params.id, pw = String(req.body.password ?? '');
  await userInScope(req, id);
  if (pw.length < 8) throw new HttpError(400, '비밀번호는 8자 이상이어야 합니다.');
  const must = req.body.mustChange ? 1 : 0;
  const [r] = await pool.query('UPDATE users SET password_hash = ?, must_change_pw = ? WHERE id = ?', [await bcrypt.hash(pw, 11), must, id]);
  if (!r.affectedRows) throw new HttpError(404, '사용자가 없습니다.');
  await audit(req, 'user_set_pw', `id=${id}${must ? ' (다음 로그인 시 변경)' : ''}`, null);
  res.json({ ok: true });
}));
app.post('/api/admin/users/:id/approve', staff, wrap(async (req, res) => {   // 직원 등록 승인
  const id = +req.params.id;
  await userInScope(req, id);
  const [[u]] = await pool.query('SELECT u.id, u.site_id, u.username, u.display_name, u.phone, u.email, s.name AS site_name FROM users u LEFT JOIN sites s ON s.id = u.site_id WHERE u.id = ? AND u.approved = 0', [id]);
  if (!u) throw new HttpError(404, '승인 대기 중인 사용자가 아닙니다.');
  const staffAdded = false;
  await pool.query('UPDATE users SET approved = 1 WHERE id = ?', [id]);
  await audit(req, 'user_approve', `${u.display_name} (${u.username})`, u.site_id);
  notify('approve', `이름: ${u.display_name}\n아이디: ${u.username}\n현장: ${u.site_name || '-'}\n승인한 사람: ${req.user.username}`);
  res.json({ ok: true, staffAdded });
}));
app.get('/api/admin/pending-count', staff, wrap(async (req, res) => {
  const pm = PM(req);
  const [[r]] = await pool.query(`SELECT COUNT(*) n FROM users u ${pm ? 'JOIN sites s ON s.id = u.site_id AND s.project_id = ?' : ''} WHERE u.approved = 0`, pm ? [pm] : []);
  res.json({ pending: r.n });
}));
// 🩺 서비스 상태판 (전체 관리자): 앱·DB·도면 서비스·자동 백업
const convCall = (p, method = 'GET', body = null) => new Promise(resolve => {
  const data = body ? Buffer.from(JSON.stringify(body)) : null;
  const r = require('http').request(new URL(p, TUNNEL_CONV), { method, timeout: 15000, headers: { 'x-user-role': 'admin', 'content-length': data ? data.length : 0, ...(data ? { 'content-type': 'application/json' } : {}) } }, x => {
    let b = ''; x.on('data', c => b += c); x.on('end', () => { try { resolve({ code: x.statusCode, ...JSON.parse(b) }); } catch (e) { resolve({ code: x.statusCode, error: b.slice(0, 200) }); } }); });
  r.on('timeout', () => r.destroy(new Error('응답 없음'))); r.on('error', e => resolve({ code: 0, error: e.message })); r.end(data || undefined); });
app.get('/api/admin/health', admin, wrap(async (req, res) => {
  const t0 = Date.now(); let db = { ok: false };
  try { const [[c]] = await pool.query("SELECT (SELECT COUNT(*) FROM users) users, (SELECT COUNT(*) FROM sites) sites, (SELECT COUNT(*) FROM exc_link WHERE exec_code <> '') linked, (SELECT COUNT(*) FROM sessions) sessions");
    const [[z]] = await pool.query('SELECT ROUND(SUM(data_length + index_length)) b FROM information_schema.tables WHERE table_schema = DATABASE()');
    db = { ok: true, ms: Date.now() - t0, bytes: +z.b || 0, ...c }; } catch (e) { db = { ok: false, error: e.message }; }
  let backup = null; try { const [[r]] = await pool.query("SELECT v FROM app_settings WHERE k = 'backup_last'"); backup = r ? JSON.parse(r.v) : null; } catch (e) { }
  const conv = await convCall('/status'), m = process.memoryUsage();
  res.json({ exc: await EXC.status(), app: { version: APP_VERSION, uptime: Math.round((Date.now() - APP_T0) / 1000), rss: m.rss, heap: m.heapUsed, node: process.version, errors: APP_ERRS.slice(-10) }, db, conv, backup, now: Date.now() / 1000 });
}));
// 💾 도면 저장공간 (전체 관리자): 도면·측량 저장 한도 보기·늘리기 — 도면 서비스 DATA/limits.json에 저장, 디스크 남은 공간 안에서만
app.get('/api/admin/storage', admin, wrap(async (req, res) => {
  const r = await convCall('/limits'); if (r.code !== 200) throw new HttpError(r.code === 403 ? 403 : 502, r.error || '도면 서비스에서 저장공간을 읽지 못했습니다.'); delete r.code; res.json(r);
}));
app.put('/api/admin/storage', admin, wrap(async (req, res) => {
  const b = req.body || {}, n = k => (b[k] === undefined || b[k] === null || b[k] === '') ? undefined : Math.round(+b[k]);
  const body = { totalMb: n('totalMb'), fileMb: n('fileMb'), surveyMb: n('surveyMb') };
  if (Object.values(body).some(v => v !== undefined && !Number.isFinite(v))) throw new HttpError(400, '저장공간 값은 숫자(MB)로 넣어 주세요.');
  const r = await convCall('/limits', 'PUT', body); if (r.code !== 200) throw new HttpError(r.code === 400 || r.code === 403 ? r.code : 502, r.error || '저장공간을 바꾸지 못했습니다.');
  const f = r.before || {}; await audit(req, 'tunnel_storage', `💾 도면 저장공간 ${f.totalMb}→${r.totalMb} MB · 파일 하나 ${f.fileMb}→${r.fileMb} MB · 측량 ${f.surveyMb}→${r.surveyMb} MB`, null);
  delete r.code; res.json(r);
}));
app.post('/api/admin/conv-restart', admin, wrap(async (req, res) => {
  const r = await convCall('/restart', 'POST'); if (r.code !== 200) throw new HttpError(502, '도면 서비스를 다시 켜지 못했습니다: ' + (r.error || r.code));
  await audit(req, 'tunnel_restart', '🩺 상태판에서 도면 서비스 다시 켜기', null); res.json({ ok: true });
}));
app.get('/api/admin/telegram', admin, wrap(async (req, res) => { res.json(tgPublic(await tgConfig(true))); }));
app.put('/api/admin/telegram', admin, wrap(async (req, res) => {
  const b = req.body || {}, cur = await tgConfig(true), next = { ...cur };
  next.enabled = !!b.enabled;
  const list = Array.isArray(b.recipients) ? b.recipients : [];
  if (list.length > 30) throw new HttpError(400, '받는 사람은 30곳까지 넣을 수 있습니다.');
  const seen = new Set();
  next.recipients = list.map((x, i) => {
    const r = { name: str(x && x.name, 40), chatId: str(x && x.chatId, 40), enabled: !!(x && x.enabled),
      events: Object.fromEntries(Object.keys(TG_EVENTS).map(k => [k, !!(x && x.events && x.events[k])])) };
    if (!r.chatId) throw new HttpError(400, `${i + 1}번째 받는 사람의 Chat ID를 넣으세요.`);
    if (!RE_CHAT.test(r.chatId)) throw new HttpError(400, `${i + 1}번째 (${r.name || r.chatId}): Chat ID는 숫자(예: 123456789, 그룹은 -100…) 또는 @채널이름 입니다.`);
    if (seen.has(r.chatId)) throw new HttpError(400, `Chat ID ${r.chatId}가 두 번 들어 있습니다.`); seen.add(r.chatId);
    return r;
  });
  delete next.chatId; delete next.events;
  if (b.clearToken) next.token = '';
  else if (b.token) { const t = str(b.token, 100); if (!/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(t)) throw new HttpError(400, '봇 토큰 형식이 아닙니다. (예: 123456789:AA…)'); next.token = t; }
  if (next.enabled && (!next.token || !next.recipients.some(x => x.enabled))) throw new HttpError(400, '알림을 켜려면 봇 토큰과, 사용 중인 받는 사람이 하나 이상 있어야 합니다.');
  await pool.query("INSERT INTO app_settings (k, v) VALUES ('telegram', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [JSON.stringify(next)]);
  tgCache = null;
  await audit(req, 'telegram_settings', `${next.enabled ? '사용' : '끔'} · 받는 사람 ${next.recipients.filter(x => x.enabled).length}/${next.recipients.length}곳`, null);
  res.json(tgPublic(next));
}));
app.post('/api/admin/telegram/test', admin, wrap(async (req, res) => {
  // body.chatId 가 있으면 그 한 곳만, 없으면 저장된 받는 사람 전체(사용 중인 곳)에 보냄
  const c = await tgConfig(true), only = str(req.body && req.body.chatId, 40);
  if (!c.token) throw new HttpError(400, '먼저 봇 토큰을 저장하세요.');
  const to = only ? c.recipients.filter(x => x.chatId === only) : c.recipients.filter(x => x.enabled);
  if (!to.length) throw new HttpError(400, only ? '먼저 이 받는 사람을 저장하세요.' : '사용 중인 받는 사람이 없습니다.');
  const rs = await Promise.allSettled(to.map(x => tgSend(c.token, x.chatId, `🚇 터널관리 · 테스트 알림\n${x.name ? x.name + '님, ' : ''}이 메시지가 보이면 텔레그램 알림 설정이 맞습니다. (${req.user.username})`)));
  res.json({ results: to.map((x, i) => ({ name: x.name, chatId: x.chatId, ok: rs[i].status === 'fulfilled', error: rs[i].status === 'rejected' ? rs[i].reason.message : '' })) });
}));
app.post('/api/admin/telegram/chats', admin, wrap(async (req, res) => {   // Chat ID 찾기: 봇에게 최근 온 메시지의 대화방 목록
  const c = await tgConfig(true);
  if (!c.token) throw new HttpError(400, '먼저 봇 토큰을 저장하세요.');
  let j;
  try { const r = await fetch(`https://api.telegram.org/bot${c.token}/getUpdates?limit=50`, { signal: AbortSignal.timeout(10000) }); j = await r.json(); }
  catch (e) { throw new HttpError(502, '텔레그램 연결 실패: ' + e.message); }
  if (!j.ok) throw new HttpError(502, '텔레그램 오류: ' + (j.description || ''));
  const seen = new Map();
  (j.result || []).forEach(u => { const ch = (u.message || u.channel_post || u.my_chat_member || {}).chat; if (ch) seen.set(ch.id, { id: String(ch.id), type: ch.type, name: ch.title || [ch.first_name, ch.last_name].filter(Boolean).join(' ') || ch.username || '' }); });
  res.json({ chats: [...seen.values()] });
}));
app.post('/api/admin/users/:id/reset-password', staff, wrap(async (req, res) => {
  const id = +req.params.id, temp = genPassword();
  await userInScope(req, id);
  const [r] = await pool.query('UPDATE users SET password_hash = ?, must_change_pw = 1 WHERE id = ?', [await bcrypt.hash(temp, 11), id]);
  if (!r.affectedRows) throw new HttpError(404, '사용자가 없습니다.');
  await audit(req, 'user_reset_pw', `id=${id}`, null);
  res.json({ ok: true, tempPassword: temp });
}));
app.delete('/api/admin/users/:id', staff, wrap(async (req, res) => {
  const id = +req.params.id;
  await userInScope(req, id);
  if (id === req.user.id) throw new HttpError(400, '자기 자신은 삭제할 수 없습니다.');
  await pool.query('DELETE FROM users WHERE id = ?', [id]);
  await audit(req, 'user_delete', `id=${id}`, null);
  res.json({ ok: true });
}));
app.get('/api/admin/audit', staff, wrap(async (req, res) => {
  const pm = PM(req);
  const [r] = await pool.query(`SELECT a.created_at, a.username, a.action, a.detail, a.ip, s.code AS site
    FROM audit_log a ${pm ? 'JOIN' : 'LEFT JOIN'} sites s ON s.id = a.site_id ${pm ? 'AND s.project_id = ?' : ''} ORDER BY a.id DESC LIMIT 200`, pm ? [pm] : []);
  res.json({ logs: r });
}));

/* ------------------------------------------------------------------ 페이지 */
app.get('/', (req, res) => res.redirect('/tunnel'));
app.get(['/help', '/about'], (req, res) => res.redirect('/tunnel/help'));   // 예전 주소
// 터널관리 아이콘(파비콘·홈 화면 아이콘): public/static/tunnel/icons/<세트>/ 에 여러 벌 저장, 쓰는 세트는 app_settings 'tunnel_icon' (전체 관리자가 바꿈)
const TICON_DIR = path.join(__dirname, 'public', 'static', 'tunnel', 'icons');
const TICON = JSON.parse(fs.readFileSync(path.join(TICON_DIR, 'sets.json'), 'utf8'));
const TICON_FILES = new Set(['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png']);
let ticonCur = null;
const ticonGet = async () => { if (ticonCur) return ticonCur; let v = TICON.default;
  try { const [[r]] = await pool.query("SELECT v FROM app_settings WHERE k = 'tunnel_icon'"); if (r && TICON.sets.some(x => x.id === r.v)) v = r.v; } catch (e) { }
  return (ticonCur = v); };
app.get('/tunnel/icon/:f', wrap(async (req, res) => {
  if (!TICON_FILES.has(req.params.f)) throw new HttpError(404, '없는 파일입니다.');
  res.set('Cache-Control', 'public, max-age=300'); res.sendFile(path.join(TICON_DIR, await ticonGet(), req.params.f));
}));
// 📲 서비스 워커 — 앱 설치·빠른 다시 열기 (범위 /: /tunnel 과 /static 을 맡음 · /api 는 손대지 않음)
app.get('/sw.js', (req, res) => { res.set('Cache-Control', 'no-cache'); res.set('Service-Worker-Allowed', '/'); res.sendFile(path.join(__dirname, 'public', 'sw.js')); });
app.get('/tunnel/manifest.webmanifest', wrap(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=300'); res.type('application/manifest+json');
  res.send(JSON.stringify({ id: '/tunnel', name: '터널관리', short_name: '터널관리', description: '도면·측량자료에서 터널 선형·지보·구조물을 읽어 3D·일반도·표로 보여 줌', lang: 'ko', dir: 'ltr', scope: '/', start_url: '/tunnel', display: 'standalone', display_override: ['window-controls-overlay', 'standalone'], orientation: 'any', categories: ['productivity', 'utilities'], background_color: '#13294b', theme_color: '#13294b',
    icons: [{ src: '/tunnel/icon/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/tunnel/icon/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/tunnel/icon/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }] }));
}));
// 🧾 지적도(연속지적도): 국토교통부 브이월드 WMS(국토정보플랫폼 지적도와 같은 자료) — 인증키는 전체 관리자가 넣고(app_settings), 우리 서버가 대신 받아 줌(키는 브라우저로 보내지 않음)
let vwCache = null;
async function vwGet() {
  if (vwCache) return vwCache;
  const c = { key: process.env.VWORLD_KEY || '', domain: process.env.VWORLD_DOMAIN || '', axis: 'en' };
  try { const [rows] = await pool.query("SELECT k, v FROM app_settings WHERE k IN ('vworld_key', 'vworld_domain', 'vworld_axis')");
    for (const r of rows) { if (r.k === 'vworld_key' && r.v) c.key = r.v; if (r.k === 'vworld_domain' && r.v) c.domain = r.v; if (r.k === 'vworld_axis' && r.v) c.axis = r.v; } } catch (e) { }
  return (vwCache = c);
}
async function vwFetch(c, crs, b, w, h, axis) {   // b = [동 최소, 북 최소, 동 최대, 북 최대]
  const bb = axis === 'ne' ? [b[1], b[0], b[3], b[2]] : b;
  const u = `https://api.vworld.kr/req/wms?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=lp_pa_cbnd_bubun,lp_pa_cbnd_bonbun&STYLES=lp_pa_cbnd_bubun_line,lp_pa_cbnd_bonbun_line&CRS=EPSG:${crs}&BBOX=${bb.join(',')}&WIDTH=${w}&HEIGHT=${h}&FORMAT=image/png&TRANSPARENT=true&EXCEPTIONS=text/xml&KEY=${encodeURIComponent(c.key)}&DOMAIN=${encodeURIComponent(c.domain)}`;
  const r = await fetch(u, { headers: c.domain ? { Referer: c.domain } : {}, signal: AbortSignal.timeout(15000) });
  const ct = r.headers.get('content-type') || '', buf = Buffer.from(await r.arrayBuffer()), img = r.ok && ct.startsWith('image/');
  return { ok: img, ct, buf, txt: img ? '' : buf.toString('utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) };
}
app.get('/api/tile/cadastral', auth(), wrap(async (req, res) => {
  const c = await vwGet(); if (!c.key) throw new HttpError(404, '지적도 인증키가 없습니다.');
  const crs = String(req.query.crs || ''), b = String(req.query.bbox || '').split(',').map(Number), w = Math.round(+req.query.w || 512);
  if (!/^(5181|5185|5186|5187|5188)$/.test(crs) || b.length !== 4 || b.some(v => !Number.isFinite(v)) || !(b[2] > b[0] && b[3] > b[1]) || b[2] - b[0] > 6000 || b[3] - b[1] > 6000 || !(w >= 64 && w <= 1024)) throw new HttpError(400, '잘못된 지적도 범위입니다.');
  const h = Math.round(w * (b[3] - b[1]) / (b[2] - b[0])); if (!(h >= 16 && h <= 1024)) throw new HttpError(400, '잘못된 지적도 범위입니다.');
  const r = await vwFetch(c, crs, b, w, h, c.axis);
  if (!r.ok) return res.status(502).type('text/plain; charset=utf-8').send(r.txt || '지적도를 받지 못했습니다.');
  res.set('Content-Type', r.ct); res.set('Cache-Control', 'private, max-age=604800'); res.send(r.buf);
}));
app.get('/api/tunnel-mapkeys', auth(), wrap(async (req, res) => { const c = await vwGet(); res.json({ vworld: !!c.key, domain: c.domain }); }));
app.put('/api/tunnel-mapkeys', admin, wrap(async (req, res) => {
  const b = req.body || {};
  if (b.clear) { await pool.query("DELETE FROM app_settings WHERE k IN ('vworld_key', 'vworld_domain', 'vworld_axis')"); vwCache = null; await audit(req, 'tunnel_mapkey', '지적도(브이월드) 인증키 지움', null); return res.json({ vworld: !!(await vwGet()).key }); }
  const key = String(b.vworldKey || '').trim(), domain = String(b.domain || '').trim().replace(/\/+$/, '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(key)) throw new HttpError(400, '브이월드 인증키 형식이 아닙니다. (예: 0A1B2C3D-…)');
  if (!/^https?:\/\/[^\s/]+$/.test(domain)) throw new HttpError(400, '서비스 URL은 https://tunnel.example.com 처럼 넣으세요 (인증키를 받을 때 적은 주소).');
  const c = { key, domain }, T = [197800, 551600, 198200, 552000];   // 서울시청 주변 400m (EPSG:5186)
  let best = null, msg = '';
  for (const axis of ['en', 'ne']) { try { const r = await vwFetch(c, 5186, T, 256, 256, axis); if (r.ok) { if (!best || r.buf.length > best.n) best = { axis, n: r.buf.length }; } else msg = r.txt; } catch (e) { msg = e.message; } }
  if (!best) throw new HttpError(400, '브이월드에서 지적도를 받지 못했습니다 — 인증키·서비스 URL을 확인하세요. ' + (msg ? `(${msg})` : ''));
  for (const [k, v] of [['vworld_key', key], ['vworld_domain', domain], ['vworld_axis', best.axis]]) await pool.query("INSERT INTO app_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [k, v]);
  vwCache = null; await audit(req, 'tunnel_mapkey', `지적도(브이월드) 인증키 등록 · ${domain}`, null);
  res.json({ vworld: true, domain, test: best.n });
}));
app.get('/api/tunnel-icon', wrap(async (req, res) => res.json({ current: await ticonGet(), sets: TICON.sets })));
app.put('/api/tunnel-icon', admin, wrap(async (req, res) => {
  const id = String((req.body || {}).id || '');
  if (!TICON.sets.some(x => x.id === id)) throw new HttpError(400, '없는 아이콘입니다.');
  await pool.query("INSERT INTO app_settings (k, v) VALUES ('tunnel_icon', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [id]);
  ticonCur = id; await audit(req, 'tunnel_icon', `터널관리 아이콘 → ${id} (${TICON.sets.find(x => x.id === id).name})`, null);
  res.json({ current: id, sets: TICON.sets });
}));
app.get('/tunnel/help', (req, res) => res.sendFile(path.join(__dirname, 'public', 'tunnel-help.html')));   // 📖 터널관리 사용법 (로그인 없이)
app.get('/tunnel', (req, res) => res.sendFile(path.join(__dirname, 'public', 'tunnel.html')));   // 터널관리 (로그인 없이도 열림 — 직접 입력은 브라우저에만 저장)
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/admin', wrap(async (req, res) => {
  const u = await currentUser(req);
  if (!u) return res.redirect('/login');
  if (!pickSite(u)) return res.redirect('/tunnel');
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
}));
app.get('/favicon.ico', (req, res) => res.redirect('/tunnel/icon/favicon.ico'));
app.use('/static/tunnel', express.static(path.join(__dirname, 'public', 'static', 'tunnel'), { maxAge: 0, etag: true, lastModified: true, setHeaders: r => r.set('Cache-Control', 'no-cache') }));   // 화면 모듈(app.js·align.js…)은 배포 뒤 바로 새것 (ETag로 확인만)
app.use('/static', express.static(path.join(__dirname, 'public', 'static'), { maxAge: '1h' }));

/* ------------------------------------------------------------------ 🔗 굴착관리 연동 */
const canMgr = auth(['admin', 'pmanager', 'manager']);
EXC.routes(app, { auth, admin, canMgr, needSite, wrap, audit, HttpError, str });

app.use('/api', (req, res) => res.status(404).json({ error: '없는 API 입니다.' }));
app.use((err, req, res, next) => {   // eslint-disable-line no-unused-vars
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: '요청이 너무 큽니다.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: '요청 형식이 올바르지 않습니다.' });
  console.error(err);
  res.status(500).json({ error: '서버 오류가 발생했습니다.' });
});

/* ------------------------------------------------------------------ 초기 계정 */
async function bootstrap() {
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
  if (!n) {
    const name = env.ADMIN_USERNAME || 'admin', pw = env.ADMIN_PASSWORD;
    if (!pw) { console.error('관리자 계정이 없습니다. ADMIN_PASSWORD 를 설정하세요.'); process.exit(1); }
    await pool.query("INSERT INTO users (username, password_hash, display_name, role, must_change_pw) VALUES (?,?,?,'admin',1)",
      [name, await bcrypt.hash(pw, 11), '전체 관리자']);
    console.log(`관리자 계정 생성: ${name}`);
  }
  const [[{ c }]] = await pool.query('SELECT COUNT(*) AS c FROM sites');
  if (!c && env.SEED_SITE_CODE) {
    const { splitSiteName } = require('./db');
    const nm = splitSiteName(env.SEED_SITE_NAME || env.SEED_SITE_CODE);
    await pool.query('INSERT IGNORE INTO projects (name) VALUES (?)', [nm.project]);
    const [[p]] = await pool.query('SELECT id FROM projects WHERE name = ?', [nm.project]);
    const [r] = await pool.query('INSERT INTO sites (project_id, code, name, part_name) VALUES (?,?,?,?)', [p.id, env.SEED_SITE_CODE, env.SEED_SITE_NAME || env.SEED_SITE_CODE, nm.part]);
    await syncSiteNames(pool, r.insertId);
    console.log(`예시 현장 생성: ${env.SEED_SITE_CODE}`);
    if (env.SEED_SITE_USER && env.SEED_SITE_PASSWORD) {
      await pool.query("INSERT INTO users (site_id, username, password_hash, display_name, role, must_change_pw) VALUES (?,?,?,?,'manager',1)",
        [r.insertId, env.SEED_SITE_USER, await bcrypt.hash(env.SEED_SITE_PASSWORD, 11), '현장 관리자']);
      console.log(`현장 관리자 계정 생성: ${env.SEED_SITE_USER}`);
    }
  }
}

// 작업 기록(audit_log)은 1년만 보관 — 시작할 때와 하루에 한 번 1년 지난 기록을 지움
async function pruneAudit() {
  try { const [r] = await pool.query('DELETE FROM audit_log WHERE created_at < NOW() - INTERVAL 1 YEAR'); if (r.affectedRows) console.log(`작업 기록 정리: 1년 지난 ${r.affectedRows}건 삭제`); }
  catch (e) { console.error('작업 기록 정리 실패', e.message); }
}
migrate().then(bootstrap).then(() => {
  pruneAudit(); setInterval(pruneAudit, 24 * 3600e3).unref();
  EXC.start();   // 🔗 굴착관리 연동: 30분마다 가져오기
  const srv = app.listen(PORT, () => console.log(`터널관리 서비스 v${APP_VERSION} 시작: :${PORT}`));
  srv.requestTimeout = 30 * 60e3;   // 큰 도면 조각 올리기
}).catch(e => { console.error('시작 실패', e); process.exit(1); });
