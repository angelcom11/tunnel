// 📲 앱 껍데기: 서버 주소를 기억해 두고 그 주소의 /tunnel 화면을 그대로 엶 (화면·분석은 서버 것 — 웹과 같은 결과)
const K = 'tunnel.server', $ = id => document.getElementById(id);
const norm = v => { v = String(v || '').trim().replace(/\/+$/, ''); if (v && !/^https?:\/\//i.test(v)) v = 'https://' + v; return v; };
async function open(u) {
  $('e').textContent = '';
  try {
    const r = await fetch(u + '/healthz', { cache: 'no-store' });
    const j = await r.json();
    if (!j.ok) throw new Error('터널관리 서버가 아닙니다');
  } catch (err) { $('e').textContent = '서버에 연결하지 못했습니다 — 주소와 인터넷 연결을 확인하세요. (' + (err.message || err) + ')'; return; }
  localStorage.setItem(K, u);
  location.replace(u + '/tunnel');
}
if (location.hash === '#reset') localStorage.removeItem(K);
const saved = localStorage.getItem(K);
if (saved) { $('u').value = saved; open(saved); }
$('go').onclick = () => { const u = norm($('u').value); if (!u) { $('e').textContent = '주소를 넣어 주세요.'; return; } open(u); };
$('u').onkeydown = e => { if (e.key === 'Enter') $('go').click(); };
