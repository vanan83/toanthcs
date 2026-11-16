// api.js — lưu trong máy (localStorage) và gọi máy chủ Apps Script.
import { APP_URL } from './config.js';

/* ===== PVA busy kit — báo "đang chờ máy chủ" cho đỡ sốt ruột (dùng chung cho các app) =====
   pvaBusy()      -> bắt đầu chờ, trả về hàm stop() gọi khi xong.
   pvaWrap(p)     -> bọc một Promise: tự bắt đầu / kết thúc.
   Hiển thị: thanh chạy trên đầu trang (tới ~92%, xong chạy hết 100%), vòng quay trên nút vừa bấm
   (tạm khóa nút), chờ quá 0,8 giây thì hiện ô "Đang xử lý… N giây" ở dưới màn hình. */
(function () {
  if (window.pvaBusy) return;
  var CSS = '#pvaBar{position:fixed;top:0;left:0;height:4px;width:0;z-index:2147483000;opacity:0;pointer-events:none;'
    + 'transition:width .35s ease;background:linear-gradient(90deg,#f5a524,#ffd27a,#1767d8,#f5a524);background-size:200% 100%;'
    + 'box-shadow:0 0 10px rgba(245,165,36,.6);border-radius:0 3px 3px 0}'
    + '#pvaBar.on{opacity:1;animation:pvaShine 1.2s linear infinite}'
    + '#pvaBar.done{transition:width .25s ease,opacity .3s ease .25s;opacity:0}'
    + '@keyframes pvaShine{from{background-position:0 0}to{background-position:-200% 0}}'
    + '#pvaPill{position:fixed;left:50%;bottom:22px;transform:translate(-50%,20px);z-index:2147483000;opacity:0;pointer-events:none;'
    + 'display:flex;align-items:center;gap:10px;padding:10px 18px;border-radius:999px;background:rgba(12,40,80,.92);color:#fff;'
    + 'font:600 13.5px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;box-shadow:0 10px 30px rgba(5,18,40,.35);'
    + 'transition:opacity .2s,transform .2s;max-width:92vw}'
    + '#pvaPill.on{opacity:1;transform:translate(-50%,0)}'
    + '#pvaPill i{width:16px;height:16px;border-radius:50%;border:2.5px solid rgba(255,255,255,.3);border-top-color:#ffc64a;'
    + 'animation:pvaSpin .8s linear infinite;flex:none}'
    + '@keyframes pvaSpin{to{transform:rotate(360deg)}}'
    + '.pva-loading{pointer-events:none!important;cursor:progress!important}'
    + '.pva-loading::before{content:"";display:inline-block;vertical-align:-3px;width:13px;height:13px;margin-right:7px;'
    + 'border-radius:50%;border:2.5px solid currentColor;border-right-color:transparent;opacity:.85;animation:pvaSpin .7s linear infinite}'
    + 'body.pva-busy{cursor:progress}';
  var n = 0, t0 = 0, grow = null, pillT = null, tick = null, bar, pill, txt;
  function ui() {
    if (bar) return true;
    if (!document.body) return false;
    var st = document.createElement('style'); st.textContent = CSS; (document.head || document.body).appendChild(st);
    bar = document.createElement('div'); bar.id = 'pvaBar'; document.body.appendChild(bar);
    pill = document.createElement('div'); pill.id = 'pvaPill'; pill.innerHTML = '<i></i><span>Đang xử lý…</span>';
    document.body.appendChild(pill); txt = pill.lastChild;
    return true;
  }
  window.pvaBusy = function () {
    if (!ui()) return function () {};
    var btn = document.activeElement;
    if (!(btn && (btn.tagName === 'BUTTON' || /(^|\s)(btn|button)(\s|$)/.test(btn.className || '')) && !btn.disabled)) btn = null;
    if (btn) { btn.classList.add('pva-loading'); btn.disabled = true; }
    if (n++ === 0) {
      t0 = Date.now();
      bar.classList.remove('done'); bar.style.width = '0'; void bar.offsetWidth; bar.classList.add('on');
      var w = 8; bar.style.width = w + '%';
      clearInterval(grow); grow = setInterval(function () { w += (92 - w) * 0.07; bar.style.width = w.toFixed(1) + '%'; }, 300);
      document.body.classList.add('pva-busy');
      pillT = setTimeout(function () {
        var upd = function () {
          var s = Math.round((Date.now() - t0) / 1000);
          txt.textContent = 'Đang xử lý…' + (s >= 2 ? ' ' + s + ' giây' : '') + (s >= 15 ? ' (máy chủ đang làm việc nặng, vui lòng đợi)' : '');
        };
        upd(); pill.classList.add('on'); tick = setInterval(upd, 1000);
      }, 800);
    }
    var stopped = false;
    return function () {
      if (stopped) return; stopped = true;
      if (btn) { btn.classList.remove('pva-loading'); btn.disabled = false; }
      if (--n > 0) return;
      n = 0; clearTimeout(pillT); clearInterval(tick); clearInterval(grow);
      pill.classList.remove('on'); document.body.classList.remove('pva-busy');
      bar.style.width = '100%'; bar.classList.add('done');
      setTimeout(function () { if (!n) { bar.classList.remove('on', 'done'); bar.style.width = '0'; } }, 600);
    };
  };
  window.pvaWrap = function (p) {
    var stop = window.pvaBusy();
    return Promise.resolve(p).then(function (r) { stop(); return r; }, function (e) { stop(); throw e; });
  };
})();
/* ===== hết PVA busy kit ===== */


export const ls = {
  get(k, d) { try { const v = localStorage.getItem('thcs.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('thcs.' + k, JSON.stringify(v)); } catch (e) { /* bộ nhớ đầy / bị chặn */ } },
  del(k) { try { localStorage.removeItem('thcs.' + k); } catch (e) { /* bỏ qua */ } },
};

export const SERVER_ON = /^https:\/\/script\.google\.com\/.+\/exec$/.test(APP_URL) && !APP_URL.includes('DAN_MA');

/**
 * Gọi 1 chức năng của máy chủ. Gửi POST dạng text/plain (không phát sinh yêu cầu "preflight" CORS),
 * Apps Script trả JSON { ok, data } hoặc { ok:false, error, session }.
 */
/* Gọi ngầm (lưu kết quả, kiểm tra phiên) thì không hiện báo chờ */
const QUIET_FN = { saveResults: 1, whoami: 1 };
export function call(fn, args = [], token = '') {
  return QUIET_FN[fn] ? call0(fn, args, token) : window.pvaWrap(call0(fn, args, token));
}

async function call0(fn, args = [], token = '') {
  if (!SERVER_ON) throw new Error('Chưa cấu hình máy chủ (APP_URL trong js/config.js).');
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 25000);
  let res;
  try {
    res = await fetch(APP_URL, { method: 'POST', body: JSON.stringify({ fn, args, token }), signal: ctl.signal });
  } catch (e) {
    throw new Error(navigator.onLine === false ? 'Đang mất mạng. Thử lại khi có mạng.' : 'Không kết nối được máy chủ. Thử lại sau.');
  } finally { clearTimeout(timer); }
  let j;
  try { j = await res.json(); } catch (e) { throw new Error('Máy chủ trả về dữ liệu lạ. Kiểm tra lại link Web App và quyền "Bất kỳ ai".'); }
  if (!j.ok) { const e = new Error(j.error || 'Lỗi máy chủ.'); e.session = !!j.session; throw e; }
  return j.data;
}
