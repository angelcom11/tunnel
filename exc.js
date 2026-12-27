'use strict';
/* 🔗 굴착관리 연동 — 굴착관리도(다른 프로그램·다른 DB)의 읽기 전용 창구에서 방향·누계 굴진만 가져와 이 DB(exc_link)에 저장.
   - 주소·키: 전체 관리자가 관리자 화면에서 넣음 (app_settings exc_url / exc_key — 키는 브라우저로 보내지 않음)
   - 굴착관리도 쪽: GET <주소>/api/ext/tunnel/progress  (Authorization: Bearer <키>) → { sites: [{ code, name, dirs: [...] }] }
   - 30분마다 + '지금 가져오기' 버튼. 굴착관리도가 꺼져 있어도 마지막으로 가져온 값으로 그림 */
const { pool } = require('./db');

const EVERY = 30 * 60e3;
const DIRK = ['s', 'e', 'c', 'd'];
let last = { at: 0, ok: null, error: '', sites: 0 };

async function conf() {
  const [rows] = await pool.query("SELECT k, v FROM app_settings WHERE k IN ('exc_url', 'exc_key')");
  const c = { url: process.env.EXC_URL || '', key: process.env.EXC_KEY || '' };
  for (const r of rows) { if (r.k === 'exc_url' && r.v) c.url = r.v; if (r.k === 'exc_key' && r.v) c.key = r.v; }
  return c;
}
const cleanUrl = u => String(u || '').trim().replace(/\/+$/, '');
const RE_URL = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/;

// 굴착관리도에서 받기 — 숫자·짧은 글자만 남김 (다른 값은 버림)
const num = v => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null; };
const txt = (v, n) => String(v ?? '').slice(0, n);
function cleanSite(x) {
  return { code: txt(x.code, 40), name: txt(x.name, 200),
    dirs: (Array.isArray(x.dirs) ? x.dirs : []).filter(d => DIRK.includes(d.k)).map(d => ({ k: d.k, title: txt(d.title, 60), name: txt(d.name, 100),
      staStart: { u: num(d.staStart && d.staStart.u), l: num(d.staStart && d.staStart.l) }, lenU: num(d.lenU) || 0, lenL: num(d.lenL) || 0,
      last: /^\d{4}-\d{2}-\d{2}$/.test(d.last || '') ? d.last : '' })) };
}
async function fetchRemote(c, code) {
  if (!c.url || !c.key) throw new Error('굴착관리 연동 주소·키가 없습니다 (전체 관리자 → 관리자 화면 🔗 굴착관리 연동).');
  let r;
  try { r = await fetch(`${c.url}/api/ext/tunnel/progress${code ? '?code=' + encodeURIComponent(code) : ''}`, { headers: { Authorization: 'Bearer ' + c.key, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000) }); }
  catch (e) { throw new Error('굴착관리도에 연결하지 못했습니다 (' + (e.cause && e.cause.code || e.name) + ')'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw new Error('굴착관리도가 연동 키를 받지 않았습니다 — 키를 다시 확인하세요.');
  if (!r.ok) throw new Error(j.error || `굴착관리도 응답 ${r.status}`);
  return { sites: (Array.isArray(j.sites) ? j.sites : []).slice(0, 2000).map(cleanSite), at: j.at || null };
}

// 연결한 현장 모두(또는 한 현장) 갱신
async function sync(siteId) {
  const c = await conf();
  const [links] = await pool.query(`SELECT site_id, exec_code FROM exc_link WHERE exec_code <> ''${siteId ? ' AND site_id = ?' : ''}`, siteId ? [siteId] : []);
  if (!links.length) return { n: 0 };
  let data;
  try { data = await fetchRemote(c, siteId ? links[0].exec_code : ''); }
  catch (e) {
    if (!siteId) last = { at: Date.now(), ok: false, error: e.message, sites: 0 };
    await pool.query(`UPDATE exc_link SET error = ? WHERE exec_code <> ''${siteId ? ' AND site_id = ?' : ''}`, [e.message.slice(0, 300), ...(siteId ? [siteId] : [])]);
    throw e;
  }
  const by = new Map(data.sites.map(s => [s.code, s]));
  for (const l of links) {
    const s = by.get(l.exec_code);
    if (s) await pool.query('UPDATE exc_link SET exec_name = ?, dirs = ?, fetched_at = NOW(), error = \'\' WHERE site_id = ?', [s.name, JSON.stringify(s.dirs), l.site_id]);
    else await pool.query('UPDATE exc_link SET error = ? WHERE site_id = ?', ['굴착관리도에 이 현장 코드가 없습니다: ' + l.exec_code, l.site_id]);
  }
  if (!siteId) last = { at: Date.now(), ok: true, error: '', sites: links.length };
  return { n: links.length };
}

async function status() {
  const c = await conf().catch(() => ({}));
  return { configured: !!(c.url && c.key), url: c.url || '', last };
}
function start() {
  const run = () => sync().catch(e => console.error('굴착관리 연동 실패:', e.message));
  setTimeout(run, 20e3).unref(); setInterval(run, EVERY).unref();
}

function routes(app, { auth, admin, canMgr, needSite, wrap, audit, HttpError, str }) {
  const linkRow = async sid => { const [[r]] = await pool.query('SELECT * FROM exc_link WHERE site_id = ?', [sid]); return r; };
  const parse = v => { try { return v ? JSON.parse(v) : null; } catch (e) { return null; } };
  const out = r => r ? { code: r.exec_code, name: r.exec_name, dirs: parse(r.dirs) || [], fetchedAt: r.fetched_at, error: r.error, updatedAt: r.updated_at } : null;

  // 전체 관리자: 연동 주소·키
  app.get('/api/admin/exc', admin, wrap(async (req, res) => { const c = await conf(); res.json({ url: c.url, keySet: !!c.key, keyHint: c.key ? '…' + c.key.slice(-4) : '', last }); }));
  app.put('/api/admin/exc', admin, wrap(async (req, res) => {
    const b = req.body || {};
    if (b.clear) { await pool.query("DELETE FROM app_settings WHERE k IN ('exc_url', 'exc_key')"); await audit(req, 'exc_settings', '굴착관리 연동 끔', null); return res.json({ url: '', keySet: false }); }
    const cur = await conf(), url = cleanUrl(b.url), key = String(b.key || '').trim() || cur.key;
    if (!RE_URL.test(url)) throw new HttpError(400, '굴착관리도 주소는 https://exec.example.com 또는 http://192.168.0.10:8095 처럼 넣으세요 (뒤에 경로 없이).');
    if (!/^[A-Za-z0-9_-]{24,100}$/.test(key)) throw new HttpError(400, '연동 키 형식이 아닙니다 — 굴착관리도 관리자 화면 🔗 터널관리 연동 키에서 만든 키를 붙여 넣으세요.');
    let n;
    try { n = (await fetchRemote({ url, key })).sites.length; } catch (e) { throw new HttpError(400, e.message); }
    for (const [k, v] of [['exc_url', url], ['exc_key', key]]) await pool.query('INSERT INTO app_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, v]);
    await audit(req, 'exc_settings', `굴착관리 연동 주소 ${url} (현장 ${n}곳 확인)`, null);
    sync().catch(() => {});
    res.json({ url, keySet: true, keyHint: '…' + key.slice(-4), sites: n });
  }));

  // 현장: 연동 상태
  app.get('/api/exc', auth(), needSite, wrap(async (req, res) => {
    const c = await conf();
    res.json({ configured: !!(c.url && c.key), link: out(await linkRow(req.siteId)), canEdit: ['admin', 'pmanager', 'manager'].includes(req.user.role) });
  }));
  // 연결할 굴착관리도 현장 고르기 목록
  app.get('/api/exc/sites', canMgr, needSite, wrap(async (req, res) => {
    let d; try { d = await fetchRemote(await conf()); } catch (e) { throw new HttpError(502, e.message); }
    res.json({ sites: d.sites.map(s => ({ code: s.code, name: s.name, dirs: s.dirs.length })) });
  }));
  // 이 현장에 연결할 굴착관리도 현장 (바꾸면 바로 가져옴)
  app.put('/api/exc/link', canMgr, needSite, wrap(async (req, res) => {
    const code = str((req.body || {}).code, 40), old = await linkRow(req.siteId);
    if (code && !/^[a-z0-9][a-z0-9_-]{1,39}$/.test(code)) throw new HttpError(400, '굴착관리도 현장 코드가 올바르지 않습니다.');
    if (!old || old.exec_code !== code) {
      await pool.query(`INSERT INTO exc_link (site_id, exec_code, updated_by) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE exec_code = VALUES(exec_code), updated_by = VALUES(updated_by), dirs = NULL, exec_name = '', fetched_at = NULL, error = ''`, [req.siteId, code, req.user.id]);
      await audit(req, 'exc_link', `굴착관리도 현장 연결 → ${code || '(끊음)'}`, req.siteId);
    }
    let err = '';
    if (code) { try { await sync(req.siteId); } catch (e) { err = e.message; } }
    res.json({ link: out(await linkRow(req.siteId)), error: err });
  }));
  app.post('/api/exc/sync', canMgr, needSite, wrap(async (req, res) => {
    const r = await linkRow(req.siteId);
    if (!r || !r.exec_code) throw new HttpError(400, '먼저 연결할 굴착관리도 현장을 고르세요.');
    try { await sync(req.siteId); } catch (e) { throw new HttpError(502, e.message); }
    res.json({ link: out(await linkRow(req.siteId)) });
  }));
}

module.exports = { routes, start, status, sync };
