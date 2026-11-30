// app.js — giao diện: chọn bài, làm bài, tiến bộ, đăng nhập, quản lý tài khoản.
// Mọi thứ chạy trong máy; máy chủ Apps Script chỉ dùng để đăng nhập và lưu kết quả lên Google Sheet.
import { SKILLS, GRADES, GRADE_INFO, CHAPTERS, make, skill, shuffle } from './gen.js';
import { rich, esc, plain } from './math.js';
import { render as drawFig } from './svg.js';
import { ls, call, SERVER_ON } from './api.js';

// Phiên bản = ngày cập nhật (năm.tháng.ngày). Mỗi lần sửa app: đổi dòng này và tăng CACHE trong sw.js.
const VERSION = '2026.11.30-2';
const VERSION_NOTE = 'In đề: nút Mẫu đề thi thử vào 10 (Toán 9, tự luận, 120 phút)'; // chỉ ghi chú trong code, không hiện ra màn hình
const ADMIN = 'Quản trị';
const LV = ['', 'Dễ', 'Vừa', 'Khó'];
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const view = $('#view');

/* ---------------- dữ liệu trong máy ---------------- */
let auth = ls.get('auth', null);
const me = () => (auth && auth.me) || null;
const who = () => (me() ? me().username : 'khach');
const isAdmin = () => !!me() && me().role === ADMIN;
const canReview = () => isAdmin() || !SERVER_ON; // trang Duyệt mẫu: Quản trị (hoặc app chạy không máy chủ)
const hist = () => ls.get('hist.' + who(), []);
const setHist = (h) => ls.set('hist.' + who(), h.slice(-300));
const queue = () => ls.get('queue.' + who(), []);
const wrongBank = () => ls.get('sai.' + who(), []);
const z2 = (n) => String(n).padStart(2, '0');
const now = () => { const d = new Date(); return `${d.getFullYear()}-${z2(d.getMonth() + 1)}-${z2(d.getDate())} ${z2(d.getHours())}:${z2(d.getMinutes())}`; };
const dmy = (t) => (t ? t.slice(0, 10).split('-').reverse().join('/') + t.slice(10) : '');
const dur = (s) => (s >= 60 ? `${Math.floor(s / 60)} phút ${s % 60} giây` : `${s} giây`);

/** Mức thành thạo từng bài: tỉ lệ đúng của 5 lượt gần nhất. */
function stats(rows) {
  const by = {}, out = {};
  rows.forEach((r) => (by[r.code] = by[r.code] || []).push(r));
  for (const c in by) {
    const l = by[c];
    let n = 0, ok = 0;
    l.slice(-5).forEach((r) => { n += r.n; ok += r.ok; });
    out[c] = { sessions: l.length, mastery: n ? Math.round((ok * 100) / n) : 0, last: l[l.length - 1].t };
  }
  return out;
}
const tone = (m) => (m >= 80 ? 'good' : m >= 50 ? 'mid' : 'low');

/* ---------------- tiện ích giao diện ---------------- */
function toast(msg, bad = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg; t.setAttribute('role', 'status');
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}
const loading = (msg = 'Đang tải…') => { view.innerHTML = `<p class="muted center pad">${msg}</p>`; };
const errBox = (e) => `<div class="card pad bad-box"><b>Có lỗi:</b> ${esc(e.message || e)}</div>`;
async function busy(btn, fn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Đang xử lý…';
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; }
}
function sessionCheck(e) {
  if (e && e.session) { logout(); toast('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.', true); location.hash = '#/dang-nhap'; return true; }
  return false;
}

/* ---------------- đồng bộ kết quả lên Google Sheet ---------------- */
let flushing = false;
async function flush() {
  if (!me() || !SERVER_ON || flushing || navigator.onLine === false) return;
  const key = 'queue.' + who(), q = ls.get(key, []);
  if (!q.length) return;
  flushing = true;
  try {
    const r = await call('saveResults', [q.slice(0, 20)], auth.token);
    const done = new Set(r.saved);
    ls.set(key, ls.get(key, []).filter((x) => !done.has(x.id)));
    if (ls.get(key, []).length) setTimeout(flush, 500);
  } catch (e) { sessionCheck(e); } finally { flushing = false; foot(); }
}

function logout() {
  auth = null; ls.del('auth'); chrome();
}

/* ---------------- bắt buộc đăng nhập (như app Bé vui học lớp 1) ---------------- */
// Có máy chủ (APP_URL đã cấu hình) thì phải đăng nhập mới dùng được app.
const mustLogin = () => SERVER_ON && !me();
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${z2(d.getMonth() + 1)}-${z2(d.getDate())}`; };
/** Hết hạn sử dụng (kiểm tra ngay trong máy, kể cả khi mất mạng). */
function expiredLocal() {
  if (!me() || !me().expires || todayStr() <= me().expires) return false;
  const until = dmy(me().expires);
  logout(); toast(`Tài khoản đã hết hạn sử dụng (dùng đến ${until}). Liên hệ quản trị để gia hạn.`, true);
  return true;
}
/** Mỗi lần mở app (khi có mạng): hỏi máy chủ tài khoản còn hợp lệ không (bị khoá, hết hạn, đổi mật khẩu ở máy khác…). */
async function verifySession() {
  if (!me() || !SERVER_ON || navigator.onLine === false) return;
  try {
    const u = await call('whoami', [], auth.token);
    auth.me = u; ls.set('auth', auth); chrome();
  } catch (e) {
    if (e.session) { logout(); toast('Phiên đăng nhập không còn hiệu lực (tài khoản bị khoá, hết hạn hoặc đã đổi mật khẩu). Vui lòng đăng nhập lại.', true); location.hash = '#/dang-nhap'; route(); }
  }
}

/* ---------------- khung trang ---------------- */
function chrome() {
  const locked = mustLogin();
  $('.nav').hidden = locked;
  $('#navAcc').hidden = !isAdmin();
  $('#navRev').hidden = !canReview();
  const b = $('#meBtn');
  if (me()) {
    const nm = me().name || me().username, w = nm.trim().split(/\s+/);
    const ini = (w.length > 1 ? w[0][0] + w[w.length - 1][0] : nm.slice(0, 2)).toUpperCase();
    b.innerHTML = `<span class="av" aria-hidden="true">${esc(ini)}</span><span class="mename">${esc(nm)}</span>`;
    b.title = nm;
  } else b.textContent = 'Đăng nhập';
  b.href = me() ? '#/ca-nhan' : '#/dang-nhap';
  b.hidden = !SERVER_ON || locked;
  foot();
}
function foot() {
  const n = queue().length, off = navigator.onLine === false;
  const [vd, vn] = VERSION.split('-');
  $('#foot').innerHTML = '<div class="foot-author">Tác giả: Phạm Văn An · Điện thoại: <a href="tel:0848355888">0848.355.888</a></div>' +
    `<div>Phiên bản: ${vd.split('.').reverse().join('/')}${vn ? ` (lần ${vn})` : ''}` +
    (off ? ' · <b>Đang ngoại tuyến</b> (vẫn làm bài được)' : '') +
    (n ? ` · Chờ đồng bộ ${n} lượt` : '') + '</div>';
}
function navActive() {
  const h = location.hash || '#/';
  $$('.nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#/' ? h === '#/' || h.startsWith('#/luyen') : h.startsWith(a.getAttribute('href'))));
}

/* ================= TRANG CHỦ: chọn lớp, chọn bài ================= */
const setGrade = (g) => { if (g) document.body.dataset.grade = g; else delete document.body.dataset.grade; };
const HERO_ART = `<svg class="hero-art" viewBox="0 0 220 180" aria-hidden="true">
  <g stroke="currentColor" stroke-opacity=".18">${[20, 50, 80, 110, 140, 170, 200].map((x) => `<line x1="${x}" y1="10" x2="${x}" y2="170"/>`).join('')}
  ${[20, 50, 80, 110, 140].map((y) => `<line x1="10" y1="${y}" x2="210" y2="${y}"/>`).join('')}</g>
  <path d="M15 140H208M110 168V14" stroke="currentColor" stroke-opacity=".55" stroke-width="2"/>
  <path d="M40 18Q110 250 180 18" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>
  <path d="M30 160L200 40" fill="none" stroke="#ffd166" stroke-width="4" stroke-linecap="round" stroke-dasharray="2 9"/>
  <circle cx="110" cy="134" r="7" fill="#ffd166"/><circle cx="62" cy="82" r="5" fill="currentColor"/><circle cx="158" cy="82" r="5" fill="currentColor"/>
</svg>`;

function home() {
  const g = GRADES.includes(+ls.get('grade', 6)) ? +ls.get('grade', 6) : 6, rows = hist(), st = stats(rows), wb = wrongBank().length;
  setGrade(g);
  const total = rows.reduce((s, r) => s + r.n, 0), ok = rows.reduce((s, r) => s + r.ok, 0);
  const hello = me() ? `Chào ${esc(me().name || me().username)} 👋` : 'Toán lớp 6 → 9';
  view.innerHTML = `
  <section class="hero">
    <div class="hero-txt">
      <p class="eyebrow">${hello}</p>
      <h1>Luyện Toán mỗi ngày,<br><span>tiến bộ từng câu</span></h1>
      <p class="lead">Câu hỏi tự sinh nên không bao giờ hết đề. Có hình vẽ và lời giải chi tiết; mạng yếu hay mất mạng vẫn làm bài được.</p>
      <div class="hero-stats">${rows.length
        ? `<span><b>${rows.length}</b>lượt đã luyện</span><span><b>${total}</b>câu đã làm</span><span><b>${Math.round((ok * 100) / total)}%</b>trả lời đúng</span>`
        : `<span><b>${SKILLS.length}</b>dạng bài</span><span><b>3</b>mức độ</span><span><b>∞</b>câu hỏi</span>`}</div>
    </div>${HERO_ART}
  </section>
  <div class="grades" role="tablist" aria-label="Chọn lớp">${GRADES.map((x) => `
    <button role="tab" class="gtab" data-g="${x}" style="--gc:var(--g${x})" aria-selected="${x === g}">
      <b>Toán ${x}</b><small>${SKILLS.filter((s) => s.grade === x).length} bài</small></button>`).join('')}</div>
  <p class="gsub">${GRADE_INFO[g]}</p>
  <div class="quick">
    <a class="qbtn" href="#/luyen/tonghop-${g}"><span class="qi">🎲</span><span><b>Ôn tổng hợp Toán ${g}</b><small>Trộn mọi bài, độ khó tự điều chỉnh</small></span></a>
    ${wb ? `<a class="qbtn warm" href="#/luyen/sai"><span class="qi">🔁</span><span><b>Ôn lại ${wb} câu sai</b><small>Làm đúng thì câu đó được xoá</small></span></a>` : ''}
  </div>
  ${Object.entries(CHAPTERS[g]).map(([ch, title]) => {
    const list = SKILLS.filter((s) => s.grade === g && s.ch === ch);
    if (!list.length) return '';
    return `<section class="chap"><h2 class="chap-h"><span class="chap-n">Chương ${ch}</span>${esc(title)}</h2>
    <div class="grid">${list.map((s, i) => {
      const t = st[s.code];
      return `<a class="skill" href="#/luyen/${s.code}" style="--d:${i * 40}ms">
        <span class="sicon">${s.icon}</span>
        <span class="sbody"><small class="bai">${esc(s.bai)}</small><b>${esc(s.name)}</b>
          <span class="meta">${t ? `Thành thạo <b class="${tone(t.mastery)}t">${t.mastery}%</b> · ${t.sessions} lượt` : 'Chưa luyện · bắt đầu ngay'}</span>
          ${t ? `<span class="bar"><i class="${tone(t.mastery)}" style="width:${t.mastery}%"></i></span>` : ''}</span>
        <span class="go" aria-hidden="true">›</span></a>`;
    }).join('')}</div></section>`;
  }).join('')}`;
  $$('[data-g]').forEach((b) => (b.onclick = () => { ls.set('grade', +b.dataset.g); home(); }));
}

/* ================= LUYỆN TẬP ================= */
function quizInfo(arg) {
  if (arg === 'sai') {
    const n = wrongBank().length;
    return n ? { mode: 'sai', code: 'ON-SAI', grade: 0, icon: '🔁', title: 'Ôn lại câu sai', kicker: 'Ôn tập', max: n,
      desc: `Có ${n} câu bạn từng làm sai. Làm đúng câu nào thì câu đó được xoá khỏi danh sách.` } : null;
  }
  const m = /^tonghop-(\d)$/.exec(arg);
  if (m && GRADES.includes(+m[1])) return { mode: 'mix', code: 'TONGHOP-' + m[1], grade: +m[1], icon: '🎲', title: `Ôn tổng hợp Toán ${m[1]}`,
    kicker: `Toán ${m[1]}`, desc: 'Trộn câu hỏi từ mọi bài của lớp; độ khó tự điều chỉnh theo kết quả.' };
  const s = skill(arg);
  return s ? { mode: 'skill', code: s.code, grade: s.grade, icon: s.icon, title: s.name, kicker: `Toán ${s.grade} · Chương ${s.ch} · ${s.bai} (SGK Kết nối tri thức)`,
    desc: 'Câu hỏi đổi mới mỗi lần. Làm đúng liên tiếp thì câu khó dần lên; sai thì quay về mức dễ hơn.' } : null;
}

let Q = null; // lượt làm bài đang chạy

/** Chọn mức độ: 'auto' = tự điều chỉnh theo kết quả; '1' | '2' | '3' = giữ cố định cả lượt. */
const LEVEL_OPTS = [
  { v: 'auto', t: 'Tự động', d: 'Dễ → khó theo kết quả', dots: '⟳' },
  { v: '1', t: 'Dễ', d: 'Làm quen, nắm cách làm', dots: '●○○' },
  { v: '2', t: 'Vừa', d: 'Mức bài tập trên lớp', dots: '●●○' },
  { v: '3', t: 'Khó', d: 'Nâng cao, nhiều bước', dots: '●●●' },
];
const lvMode = () => { const v = String(ls.get('lvmode', 'auto')); return LEVEL_OPTS.some((o) => o.v === v) ? v : 'auto'; };

function practice(arg) {
  const info = quizInfo(arg);
  if (!info) { location.hash = '#/'; return; }
  const counts = info.mode === 'sai' ? [...new Set([5, 10, 20].filter((n) => n < info.max).concat(info.max))] : [10, 15, 20];
  const st = stats(hist())[info.code];
  setGrade(info.grade);
  view.innerHTML = `
  <a class="back" href="#/">‹ Chọn bài khác</a>
  <section class="setup">
    <div class="setup-head">
      <span class="sicon big">${info.icon}</span>
      <div><p class="kicker">${esc(info.kicker)}</p><h1>${esc(info.title)}</h1></div>
    </div>
    <p class="muted">${esc(info.desc)}</p>
    ${st ? `<p class="mastery">Thành thạo hiện tại: <b class="${tone(st.mastery)}t">${st.mastery}%</b> sau ${st.sessions} lượt</p>` : ''}
    ${info.mode === 'sai' ? '' : `
    <p class="label">1. Chọn mức độ</p>
    <div class="levels" role="radiogroup" aria-label="Mức độ">${LEVEL_OPTS.map((o) => `
      <button type="button" role="radio" class="lvbtn lv${o.v}" data-lv="${o.v}" aria-checked="${o.v === lvMode()}">
        <span class="lvdots">${o.dots}</span><b>${o.t}</b><small>${o.d}</small></button>`).join('')}</div>`}
    <p class="label">${info.mode === 'sai' ? '' : '2. '}Chọn số câu để bắt đầu</p>
    <div class="counts">${counts.map((n, i) => `<button class="count${i === 0 ? ' hot' : ''}" data-n="${n}"><b>${n}</b><small>câu · khoảng ${Math.max(3, Math.round(n * 0.8))} phút</small></button>`).join('')}</div>
    <ul class="tips"><li>✅ Trả lời xong xem ngay lời giải</li><li>📈 Mức Tự động: đúng liên tiếp thì câu khó dần lên</li><li>⌨️ Trên máy tính bấm phím 1–4 để chọn</li></ul>
  </section>`;
  $$('[data-lv]').forEach((b) => (b.onclick = () => {
    ls.set('lvmode', b.dataset.lv);
    $$('[data-lv]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  }));
  $$('[data-n]').forEach((b) => (b.onclick = () => start(info, +b.dataset.n)));
}

function start(info, n) {
  const st = stats(hist())[info.code], mode = info.mode === 'sai' ? 'auto' : lvMode();
  const lv = mode !== 'auto' ? +mode : st ? (st.mastery >= 90 ? 3 : st.mastery >= 75 ? 2 : 1) : 1;
  Q = { ...info, n, i: 0, ok: 0, lv, fixedLv: mode !== 'auto', streak: 0, t0: Date.now(), wrong: [], missed: [], res: [], cur: null, picked: -1,
    fixed: info.mode === 'sai' ? shuffle(wrongBank().slice()).slice(0, n) : null };
  if (Q.fixed) Q.n = Q.fixed.length;
  next();
}

function next() {
  if (Q.i >= Q.n) return finish();
  if (Q.fixed) Q.cur = Q.fixed[Q.i];
  else {
    const pool = SKILLS.filter((s) => s.grade === Q.grade);
    Q.cur = make(Q.mode === 'mix' ? pool[Math.floor(Math.random() * pool.length)].code : Q.code, Q.lv);
  }
  Q.picked = -1;
  drawQ();
  window.scrollTo(0, 0);
}

const PRAISE = ['Chính xác!', 'Đúng rồi!', 'Tuyệt vời!', 'Giỏi lắm!', 'Rất tốt!', 'Xuất sắc!'];
function drawQ() {
  const q = Q.cur, s = skill(q.code), done = Q.picked >= 0, right = Q.picked === q.ans;
  const cls = (k) => (!done ? '' : k === q.ans ? 'ok' : k === Q.picked ? 'bad' : 'dim');
  const pos = Q.i + (done ? 1 : 0);
  setGrade(s ? s.grade : Q.grade);
  view.innerHTML = `
  <div class="qtop">
    <a class="back" href="#/" id="quit"><b aria-hidden="true">✕</b> Thoát</a>
    <span class="qtitle ell">${esc(Q.title)}</span>
    <span class="clock" id="qClock" title="Thời gian làm bài">⏱ ${mmss((Date.now() - Q.t0) / 1000)}</span>
    <span class="score" title="Số câu đúng">⭐ ${Q.ok}</span>
  </div>
  <div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="${Q.n}" aria-valuenow="${pos}"><i style="width:${(pos / Q.n) * 100}%"></i></div>
  <div class="qdots" aria-label="Các câu hỏi">${Array.from({ length: Q.n }, (_, k) => `<span class="${Q.res[k] || ''}${k === Q.i ? ' cur' : ''}" title="Câu ${k + 1}${Q.res[k] === 'ok' ? ' – đúng' : Q.res[k] === 'bad' ? ' – sai' : ''}">${k + 1}</span>`).join('')}</div>
  <section class="qcard${done ? (right ? ' is-ok' : ' is-bad') : ''}">
    <div class="qmeta">
      <span class="qnum">Câu ${Q.i + 1}<small>/${Q.n}</small></span>
      <span class="lvl lv${q.lv}" title="Mức độ">${'●'.repeat(q.lv)}${'○'.repeat(3 - q.lv)} ${LV[q.lv]}</span>
      ${Q.mode !== 'skill' && s ? `<span class="pill">${s.icon} ${esc(s.name)}</span>` : ''}
    </div>
    <div class="stem">${rich(q.q)}</div>
    ${q.fig ? `<div class="figbox">${drawFig(q.fig)}</div>` : ''}
    <div class="opts">${q.opts.map((o, k) => `<button class="opt ${cls(k)}" data-k="${k}" ${done ? 'disabled' : ''}>
      <span class="key">${done && k === q.ans ? '✓' : done && k === Q.picked ? '✗' : 'ABCD'[k]}</span><span class="otx">${rich(o)}</span></button>`).join('')}</div>
    ${done ? `<div class="fb ${right ? 'ok' : 'bad'}" role="status">
        <span class="fb-ic">${right ? '🎉' : '💡'}</span>
        <div><b>${right ? PRAISE[Math.floor(Math.random() * PRAISE.length)] : `Chưa đúng rồi! Đáp án đúng là ${'ABCD'[q.ans]}.`}</b>
        <div class="exp">${rich(q.exp)}</div></div></div>
      <div class="row end"><button class="btn pri big" id="nextBtn">${Q.i + 1 >= Q.n ? 'Xem kết quả 🏁' : 'Câu tiếp theo ›'}</button></div>` : ''}
  </section>`;
  $$('.opt').forEach((b) => (b.onclick = () => answer(+b.dataset.k)));
  $('#quit').onclick = (e) => { if (Q.i > 0 && !confirm('Thoát lượt này? Kết quả sẽ không được lưu.')) e.preventDefault(); else Q = null; };
  const nb = $('#nextBtn');
  if (nb) { nb.onclick = () => { Q.i++; next(); }; nb.focus({ preventScroll: true }); }
}

function answer(k) {
  if (!Q || Q.picked >= 0) return;
  const q = Q.cur, right = k === q.ans, key = q.key || q.q + '|' + q.opts.join('|');
  Q.picked = k;
  Q.res[Q.i] = right ? 'ok' : 'bad';
  let bank = wrongBank();
  if (right) {
    Q.ok++; Q.streak++;
    if (!Q.fixedLv && Q.streak >= 2 && Q.lv < 3) { Q.lv++; Q.streak = 0; }
    if (Q.mode === 'sai') bank = bank.filter((x) => x.key !== key);
  } else {
    Q.streak = 0;
    if (!Q.fixedLv) Q.lv = Math.max(1, Q.lv - 1);
    Q.wrong.push({ q: plain(q.q).slice(0, 200), a: plain(q.opts[k]).slice(0, 80), c: plain(q.opts[q.ans]).slice(0, 80), k: q.code });
    Q.missed.push({ q, k });
    if (Q.mode !== 'sai') bank = bank.filter((x) => x.key !== key).concat([{ ...q, key }]);
  }
  ls.set('sai.' + who(), bank.slice(-60));
  drawQ();
}

function finish() {
  const secs = Math.round((Date.now() - Q.t0) / 1000), pct = Math.round((Q.ok * 100) / Q.n);
  const rec = { id: who() + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t: now(), code: Q.code,
    name: Q.title, grade: Q.grade, n: Q.n, ok: Q.ok, secs, wrong: Q.wrong };
  setHist(hist().concat([rec]));
  if (me() && SERVER_ON) { ls.set('queue.' + who(), queue().concat([rec])); flush(); }
  const msg = pct === 100 ? 'Xuất sắc! Đúng tất cả các câu.' : pct >= 80 ? 'Rất tốt! Bạn đã nắm vững dạng bài này.'
    : pct >= 50 ? 'Khá ổn. Xem lại các câu sai bên dưới rồi luyện thêm nhé.' : 'Cần luyện thêm. Đọc kỹ lời giải các câu sai rồi thử lại.';
  const info = quizInfo(Q.mode === 'sai' ? 'sai' : Q.mode === 'mix' ? 'tonghop-' + Q.grade : Q.code);
  const n = Q.n, missed = Q.missed;
  Q = null;
  const stars = pct >= 90 ? 3 : pct >= 70 ? 2 : pct >= 50 ? 1 : 0;
  view.innerHTML = `
  <section class="result">
    <div class="stars">${[1, 2, 3].map((k) => `<span class="${k <= stars ? 'on' : ''}" style="--d:${k * 180}ms">★</span>`).join('')}</div>
    <div class="ring ${tone(pct)}" style="--p:${pct}"><span>${pct}%</span></div>
    <h1>Đúng ${rec.ok}/${n} câu</h1>
    <p class="muted">${esc(rec.name)} · ⏱ ${dur(secs)}</p>
    <p class="msg">${msg}</p>
    <div class="row center">
      ${info ? '<button class="btn pri" id="again">Làm lượt mới</button>' : ''}
      <a class="btn" href="#/">Chọn bài khác</a>
    </div>
  </section>
  ${missed.length ? `<h2>Các câu làm sai</h2>${missed.map(({ q, k }) => `
    <section class="card pad review">
      <div class="stem">${rich(q.q)}</div>
      ${q.fig ? `<div class="figbox">${drawFig(q.fig)}</div>` : ''}
      <p><span class="tag bad">Bạn chọn</span> ${rich(q.opts[k])}</p>
      <p><span class="tag ok">Đáp án</span> ${rich(q.opts[q.ans])}</p>
      <div class="exp">${rich(q.exp)}</div>
    </section>`).join('')}` : ''}`;
  const again = $('#again');
  if (again) again.onclick = () => practice(info.mode === 'sai' ? 'sai' : info.mode === 'mix' ? 'tonghop-' + info.grade : info.code);
  if (pct >= 80) confetti();
  foot();
}

/** Pháo giấy chúc mừng (vài chục ô màu rơi xuống, tự xoá sau 3 giây). */
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'), colors = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#8338ec', '#ff7b00'];
  box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
  box.innerHTML = Array.from({ length: 60 }, () => `<i style="left:${Math.random() * 100}%;background:${colors[Math.floor(Math.random() * colors.length)]};
    animation-delay:${Math.random() * 0.6}s;animation-duration:${1.8 + Math.random() * 1.4}s;--r:${Math.random() * 720 - 360}deg"></i>`).join('');
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4000);
}

/* ================= TIẾN BỘ ================= */
async function progress(arg) {
  let rows = hist(), title = me() ? me().name || me().username : 'Máy này (chưa đăng nhập)', kids = null;
  const my = navSeq;
  if (isAdmin()) {
    loading();
    try {
      kids = await call('kids', [], auth.token);
      if (arg && arg !== who()) { const r = await call('progress', [arg], auth.token); rows = r.rows; title = r.user.name || r.user.username; }
    } catch (e) { if (my !== navSeq) return; if (sessionCheck(e)) return; view.innerHTML = errBox(e); return; }
    if (my !== navSeq) return; // người dùng đã chuyển sang trang khác trong lúc chờ máy chủ
  }
  const st = stats(rows), total = rows.reduce((s, r) => s + r.n, 0), ok = rows.reduce((s, r) => s + r.ok, 0);
  const since = new Date(Date.now() - 6 * 864e5), sinceS = `${since.getFullYear()}-${z2(since.getMonth() + 1)}-${z2(since.getDate())}`;
  const days = new Set(rows.filter((r) => r.t.slice(0, 10) >= sinceS).map((r) => r.t.slice(0, 10))).size;
  const weak = SKILLS.filter((s) => st[s.code] && st[s.code].mastery < 70);
  view.innerHTML = `
  <h1>Tiến bộ: ${esc(title)}</h1>
  ${kids ? `<div class="chips">${kids.map((k) => `<a class="chip ${(arg || who()) === k.username ? 'on' : ''}" href="#/tien-bo/${encodeURIComponent(k.username)}">
      ${esc(k.name)} <small>${k.sessions} lượt${k.sessions ? ` · ${k.pct}%` : ''}</small></a>`).join('')}</div>` : ''}
  <div class="tiles">
    <div class="tile"><b>${rows.length}</b><span>lượt luyện</span></div>
    <div class="tile"><b>${total}</b><span>câu đã làm</span></div>
    <div class="tile"><b>${total ? Math.round((ok * 100) / total) : 0}%</b><span>trả lời đúng</span></div>
    <div class="tile"><b>${days}/7</b><span>ngày học tuần này</span></div>
  </div>
  ${weak.length ? `<div class="card pad warn-box"><b>Nên ôn thêm:</b> ${weak.map((s) => `<a href="#/luyen/${s.code}">${esc(s.name)} (${st[s.code].mastery}%)</a>`).join(' · ')}</div>` : ''}
  ${GRADES.map((g) => {
    const list = SKILLS.filter((s) => s.grade === g && st[s.code]);
    return list.length ? `<h2>Toán ${g}</h2><div class="card">${list.map((s) => `
      <div class="prow"><span class="pname">${s.icon} ${esc(s.name)}</span>
        <span class="bar"><i class="${tone(st[s.code].mastery)}" style="width:${st[s.code].mastery}%"></i></span>
        <span class="pnum">${st[s.code].mastery}%</span><span class="muted small">${st[s.code].sessions} lượt</span></div>`).join('')}</div>` : '';
  }).join('')}
  <h2>Các lượt gần đây</h2>
  ${rows.length ? `<div class="card">${rows.slice(-30).reverse().map((r) => `
    <details class="sess"><summary><span>${dmy(r.t)}</span><span class="ell">${esc(r.name)}</span><b class="${tone((r.ok * 100) / r.n)}t">${r.ok}/${r.n}</b></summary>
      ${(r.wrong || []).length ? `<ul>${r.wrong.map((w) => `<li>${esc(w.q)}<br><span class="tag bad">Chọn</span> ${esc(w.a)} <span class="tag ok">Đúng</span> ${esc(w.c)}</li>`).join('')}</ul>`
      : '<p class="muted small">Không sai câu nào.</p>'}
    </details>`).join('')}</div>` : '<p class="muted">Chưa có lượt luyện nào.</p>'}`;
}

/* ================= ĐĂNG NHẬP / CÁ NHÂN ================= */
function loginPage() {
  if (me()) { location.hash = '#/'; return; }
  view.innerHTML = `
  <section class="login">
    <div class="login-art">${HERO_ART}<h1>Luyện Toán THCS</h1><p>Toán 6 → 9 theo SGK Kết nối tri thức · 101 dạng bài · câu hỏi tự sinh, có lời giải</p></div>
    <div class="login-box">
      <h2>Đăng nhập</h2>
      <p class="muted small">Mỗi học sinh dùng tài khoản do thầy cô / quản trị cấp. Tên đăng nhập có thể là số điện thoại.</p>
      <form id="lf" class="form">
        <label>Tên đăng nhập<input name="u" autocomplete="username" required autocapitalize="none" placeholder="vd: 0905123456"></label>
        <label>Mật khẩu<input name="p" type="password" autocomplete="current-password" required></label>
        <button class="btn pri big">Đăng nhập</button>
      </form>
      <p class="muted small">Chưa có tài khoản hoặc quên mật khẩu? Liên hệ quản trị: <b>Phạm Văn An · 0848.355.888</b></p>
    </div>
  </section>`;
  $('#lf').onsubmit = (e) => {
    e.preventDefault();
    const f = e.target, btn = $('button', f);
    busy(btn, async () => {
      try {
        auth = await call('login', [f.u.value, f.p.value]);
        ls.set('auth', auth);
        try { // lấy lịch sử trên máy chủ về máy này (để thấy mức thành thạo ngay)
          const r = await call('progress', [auth.me.username], auth.token), ids = new Set(r.rows.map((x) => x.id));
          setHist(r.rows.concat(queue().filter((x) => !ids.has(x.id))));
        } catch (e2) { /* không sao, lần sau tải lại */ }
        chrome(); toast('Xin chào ' + (auth.me.name || auth.me.username) + '!');
        location.hash = '#/';
      } catch (err) { toast(err.message, true); }
    });
  };
}

function profile() {
  if (!me()) { location.hash = '#/dang-nhap'; return; }
  const u = me(), n = queue().length;
  view.innerHTML = `
  <section class="card pad narrow">
    <h1>${esc(u.name || u.username)}</h1>
    <p class="muted">Tên đăng nhập: <b>${esc(u.username)}</b> · ${esc(u.role)}${u.expires ? ` · Dùng đến ${dmy(u.expires)}` : ''}</p>
    <p>${n ? `Còn ${n} lượt chưa gửi lên hệ thống. <button class="btn sm" id="sync">Gửi ngay</button>` : 'Mọi kết quả đã được lưu lên hệ thống.'}</p>
    <h2>Đổi mật khẩu</h2>
    <form id="pf" class="form">
      <label>Mật khẩu hiện tại<input name="o" type="password" autocomplete="current-password" required></label>
      <label>Mật khẩu mới (ít nhất 6 ký tự)<input name="n" type="password" autocomplete="new-password" minlength="6" required></label>
      <label>Nhập lại mật khẩu mới<input name="n2" type="password" autocomplete="new-password" minlength="6" required></label>
      <button class="btn pri">Đổi mật khẩu</button>
    </form>
    <hr><button class="btn" id="out">Đăng xuất</button>
  </section>`;
  const sync = $('#sync');
  if (sync) sync.onclick = () => busy(sync, flush).then(profile);
  $('#out').onclick = () => { logout(); toast('Đã đăng xuất.'); location.hash = '#/'; };
  $('#pf').onsubmit = (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.n.value !== f.n2.value) return toast('Hai lần nhập mật khẩu mới không khớp.', true);
    busy($('button', f), async () => {
      try { const r = await call('changePassword', [f.o.value, f.n.value], auth.token); auth.token = r.token; ls.set('auth', auth); f.reset(); toast('Đã đổi mật khẩu.'); }
      catch (err) { if (!sessionCheck(err)) toast(err.message, true); }
    });
  };
}

/* ================= DUYỆT MẪU (Quản trị) =================
 * Mỗi dạng bài là một "khuôn": khuôn đúng thì mọi câu sinh ra đều đúng. Trang này sinh vài câu mẫu
 * cho từng dạng × từng mức để người duyệt đọc đáp án, lời giải, hình; đánh dấu đã duyệt hoặc ghi lỗi.
 * Trạng thái lưu trong máy này (khoá 'duyet'), ghi kèm phiên bản app lúc duyệt. */
const RV = { grade: 6, code: '', lv: 0, n: 3, only: '' }; // only: '' | 'chua' | 'loi'
const rvGet = () => ls.get('duyet', {});
const rvKey = (code, lv) => code + '|' + lv;
function rvSave(code, lv, patch) {
  const all = rvGet(), k = rvKey(code, lv), cur = { ...(all[k] || {}), ...patch, v: VERSION, t: now() };
  if (!cur.ok && !cur.note) delete all[k]; else all[k] = cur;
  ls.set('duyet', all);
}
function rvCount(list, all) {
  let ok = 0, bad = 0;
  list.forEach((s) => [1, 2, 3].forEach((l) => { const r = all[rvKey(s.code, l)]; if (r && r.note) bad++; else if (r && r.ok) ok++; }));
  return { ok, bad, tot: list.length * 3 };
}
function rvSample(s, lv) {
  let q;
  try { q = make(s.code, lv); } catch (e) { return `<div class="card pad bad-box"><b>Lỗi sinh câu:</b> ${esc(e.message)}</div>`; }
  return `<div class="rv-q">
    <div class="stem">${rich(q.q)}</div>
    ${q.fig ? `<div class="figbox">${drawFig(q.fig)}</div>` : ''}
    <ol class="rv-opts">${q.opts.map((o, k) => `<li class="${k === q.ans ? 'ok' : ''}"><span class="key">${k === q.ans ? '✓' : 'ABCD'[k]}</span><span>${rich(o)}</span></li>`).join('')}</ol>
    <div class="exp"><span class="tag ok">Lời giải</span> ${rich(q.exp)}</div></div>`;
}
function reviewPage() {
  if (!canReview()) { location.hash = '#/'; return; }
  const g = RV.grade, all = rvGet();
  const gradeSk = SKILLS.filter((s) => s.grade === g);
  const skills = gradeSk.filter((s) => !RV.code || s.code === RV.code);
  const lvs = RV.lv ? [RV.lv] : [1, 2, 3];
  const c = rvCount(gradeSk, all), ca = rvCount(SKILLS, all);
  const chip = (attr, v, label, on) => `<button class="chip${on ? ' on' : ''}" data-${attr}="${v}">${label}</button>`;
  const block = (s, lv) => {
    const r = all[rvKey(s.code, lv)] || {}, state = r.note ? 'bad' : r.ok ? 'ok' : '';
    if ((RV.only === 'chua' && state) || (RV.only === 'loi' && state !== 'bad')) return '';
    return `<div class="rv-lv ${state}" data-k="${s.code}|${lv}">
      <div class="rv-lvh"><span class="lvl lv${lv}">Mức ${LV[lv]}</span>
        <label class="rv-ck"><input type="checkbox" data-ok ${r.ok ? 'checked' : ''}> Đã duyệt, đúng hết</label>
        ${state ? `<small class="muted">Cập nhật ${dmy(r.t)}${r.v !== VERSION ? ' · <b>app đã đổi từ lúc duyệt</b>' : ''}</small>` : ''}
        <button class="btn sm" data-more>🔄 Câu khác</button></div>
      <div class="rv-samples">${Array.from({ length: RV.n }, () => rvSample(s, lv)).join('')}</div>
      <label class="rv-note">⚠ Ghi lỗi (để trống nếu không có lỗi)
        <textarea data-note rows="2" placeholder="vd: câu 2 đáp án phải là 3/4; hình vẽ sai tên điểm...">${esc(r.note || '')}</textarea></label>
    </div>`;
  };
  setGrade(g);
  const body = skills.map((s) => {
    const inner = lvs.map((l) => block(s, l)).join('');
    return inner ? `<section class="card pad rv-sk"><h2><span class="sicon">${s.icon}</span> ${esc(s.name)}
      <small class="muted">${esc(s.code)} · Chương ${s.ch} · ${esc(s.bai)}</small></h2>${inner}</section>` : '';
  }).join('');
  view.innerHTML = `
  <h1>Duyệt mẫu câu hỏi</h1>
  <p class="muted">Mỗi dạng bài là một <b>khuôn</b> sinh câu: khuôn đúng thì mọi câu sinh ra đều đúng. Đọc các câu mẫu (đáp án có dấu ✓),
    xem lời giải và hình; đúng hết thì tích <b>Đã duyệt</b>, có sai thì ghi vào ô lỗi. Trạng thái lưu trên máy này.</p>
  <section class="card pad rv-bar">
    <div class="grades" role="tablist" aria-label="Chọn lớp">${GRADES.map((x) => { const k = rvCount(SKILLS.filter((s) => s.grade === x), all); return `
      <button role="tab" class="gtab" data-g="${x}" style="--gc:var(--g${x})" aria-selected="${x === g}">
        <b>Toán ${x}</b><small>${k.ok}/${k.tot} đã duyệt${k.bad ? ` · ${k.bad} lỗi` : ''}</small></button>`; }).join('')}</div>
    <div class="form"><label>Dạng bài<select id="rvCode"><option value="">Tất cả ${gradeSk.length} dạng của Toán ${g}</option>
      ${gradeSk.map((s) => `<option value="${s.code}" ${s.code === RV.code ? 'selected' : ''}>${esc(s.ch + ' · ' + s.name)}</option>`).join('')}</select></label></div>
    <div class="chips"><b class="rv-lb">Mức:</b>${[[0, 'Cả 3'], [1, 'Dễ'], [2, 'Vừa'], [3, 'Khó']].map(([v, t]) => chip('lv', v, t, RV.lv === v)).join('')}</div>
    <div class="chips"><b class="rv-lb">Số câu mẫu:</b>${[1, 3, 5].map((v) => chip('n', v, v + ' câu', RV.n === v)).join('')}</div>
    <div class="chips"><b class="rv-lb">Hiện:</b>${[['', 'Tất cả'], ['chua', 'Chưa duyệt'], ['loi', 'Có lỗi']].map(([v, t]) => chip('only', v, t, RV.only === v)).join('')}</div>
    <p class="rv-sum">Toán ${g}: <b>${c.ok}/${c.tot}</b> mức đã duyệt${c.bad ? ` · <b class="lowt">${c.bad} có lỗi</b>` : ''} ·
      Cả chương trình: <b>${ca.ok}/${ca.tot}</b>${ca.bad ? ` · <b class="lowt">${ca.bad} có lỗi</b>` : ''}</p>
    <div class="row"><button class="btn pri" id="rvAgain">🔄 Sinh bộ câu mẫu khác</button>
      <button class="btn" id="rvCopy">📋 Chép danh sách lỗi</button>
      <button class="btn danger" id="rvReset">Xoá trạng thái duyệt</button></div>
  </section>
  ${body || '<p class="muted center pad">Không có mục nào khớp bộ lọc.</p>'}`;
  $$('[data-g]').forEach((b) => (b.onclick = () => { RV.grade = +b.dataset.g; RV.code = ''; reviewPage(); }));
  $('#rvCode').onchange = (e) => { RV.code = e.target.value; reviewPage(); };
  $$('[data-lv]').forEach((b) => (b.onclick = () => { RV.lv = +b.dataset.lv; reviewPage(); }));
  $$('[data-n]').forEach((b) => (b.onclick = () => { RV.n = +b.dataset.n; reviewPage(); }));
  $$('[data-only]').forEach((b) => (b.onclick = () => { RV.only = b.dataset.only; reviewPage(); }));
  $('#rvAgain').onclick = () => { reviewPage(); toast('Đã sinh bộ câu mẫu mới.'); };
  $('#rvCopy').onclick = () => {
    const lines = Object.entries(rvGet()).filter(([, r]) => r.note).map(([k, r]) => {
      const [code, lv] = k.split('|'), s = skill(code);
      return `- ${code} (${s ? s.name : '?'}) · mức ${LV[lv]}: ${r.note}`;
    });
    if (!lines.length) { toast('Chưa có lỗi nào được ghi.'); return; }
    const text = `Lỗi duyệt mẫu Luyện Toán THCS (phiên bản ${VERSION}):\n` + lines.join('\n');
    const show = () => { const d = dialog(`<h2>Danh sách lỗi</h2><textarea class="rv-out" rows="10" readonly>${esc(text)}</textarea>
      <div class="row end"><button class="btn" data-x>Đóng</button></div>`); $('[data-x]', d).onclick = () => d.remove(); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast(`Đã chép ${lines.length} lỗi.`), show); else show();
  };
  $('#rvReset').onclick = () => { if (confirm('Xoá toàn bộ dấu "đã duyệt" và ghi lỗi trên máy này?')) { ls.del('duyet'); reviewPage(); } };
  $$('.rv-lv').forEach((box) => {
    const [code, lv] = box.dataset.k.split('|'), s = skill(code);
    const paint = () => { const r = rvGet()[box.dataset.k] || {}; box.classList.toggle('ok', !!r.ok && !r.note); box.classList.toggle('bad', !!r.note); };
    $('[data-ok]', box).onchange = (e) => { rvSave(code, +lv, { ok: e.target.checked }); paint(); };
    $('[data-note]', box).onchange = (e) => { rvSave(code, +lv, { note: e.target.value.trim() }); paint(); };
    $('[data-more]', box).onclick = () => { $('.rv-samples', box).innerHTML = Array.from({ length: RV.n }, () => rvSample(s, +lv)).join(''); };
  });
}

/* ================= QUẢN LÝ TÀI KHOẢN (Quản trị) ================= */
async function accounts() {
  if (!isAdmin()) { location.hash = '#/'; return; }
  loading();
  const my = navSeq;
  try {
    const data = await call('listUsers', [], auth.token);
    if (my === navSeq) drawAccounts(data);
  } catch (e) { if (my === navSeq && !sessionCheck(e)) view.innerHTML = errBox(e); }
}
function drawAccounts(data, edit = null) {
  const link = location.href.split('#')[0];
  const status = (u) => (!u.active ? '<span class="tag bad">Khoá</span>' : u.expired ? '<span class="tag bad">Hết hạn</span>' : '<span class="tag ok">Hoạt động</span>');
  const e = edit || { isNew: true, username: '', name: '', role: 'Học sinh', active: true, expires: '' };
  view.innerHTML = `
  <h1>Tài khoản</h1>
  <section class="card pad">
    <h2>${e.isNew ? 'Thêm tài khoản' : 'Sửa: ' + esc(e.username)}</h2>
    <form id="af" class="form two">
      <label>Tên đăng nhập<input name="username" value="${esc(e.username)}" ${e.isNew ? '' : 'readonly'} required autocapitalize="none" placeholder="vd: 0905123456"></label>
      <label>Họ tên<input name="name" value="${esc(e.name)}" placeholder="vd: Nguyễn Minh An"></label>
      <label>Vai trò<select name="role">${['Học sinh', ADMIN].map((r) => `<option ${r === e.role ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
      <label>Dùng đến hết ngày (để trống = không giới hạn)<input name="expires" type="date" value="${esc(e.expires || '')}"></label>
      ${e.isNew ? '<label>Mật khẩu (để trống = trùng tên đăng nhập)<input name="password" type="text" autocomplete="off"></label>' : ''}
      <label class="check"><input name="active" type="checkbox" ${e.active ? 'checked' : ''}> Đang hoạt động</label>
      <div class="row"><button class="btn pri">${e.isNew ? 'Thêm' : 'Lưu'}</button>${e.isNew ? '' : '<button type="button" class="btn" id="cancel">Huỷ</button>'}</div>
    </form>
  </section>
  <div class="card tbl"><table>
    <thead><tr><th>Tên đăng nhập</th><th>Họ tên</th><th>Vai trò</th><th>Trạng thái</th><th>Đăng nhập cuối</th><th></th></tr></thead>
    <tbody>${data.users.map((u) => `<tr>
      <td><b>${esc(u.username)}</b></td><td>${esc(u.name)}</td><td>${esc(u.role)}</td><td>${status(u)}${u.expires ? `<br><small>đến ${dmy(u.expires)}</small>` : ''}</td>
      <td><small>${dmy(u.lastLogin)}</small></td>
      <td class="acts"><button class="btn sm" data-a="edit" data-u="${esc(u.username)}">Sửa</button>
        <button class="btn sm" data-a="copy" data-u="${esc(u.username)}">Sao chép</button>
        ${u.username !== who() ? `<button class="btn sm" data-a="reset" data-u="${esc(u.username)}">Đặt lại MK</button>
        <button class="btn sm danger" data-a="del" data-u="${esc(u.username)}">Xoá</button>` : ''}</td></tr>`).join('')}</tbody>
  </table></div>`;
  const run = (btn, fn, args, okMsg) => busy(btn, async () => {
    try { drawAccounts(await call(fn, args, auth.token)); toast(okMsg); } catch (err) { if (!sessionCheck(err)) toast(err.message, true); }
  });
  $('#af').onsubmit = (ev) => {
    ev.preventDefault();
    const f = ev.target;
    run($('button', f), 'saveUser', [{ isNew: !!e.isNew, username: f.username.value, name: f.name.value, role: f.role.value,
      active: f.active.checked, expires: f.expires.value, password: f.password ? f.password.value : '' }], 'Đã lưu tài khoản.');
  };
  const c = $('#cancel');
  if (c) c.onclick = () => drawAccounts(data);
  $$('[data-a]').forEach((b) => (b.onclick = () => {
    const u = data.users.find((x) => x.username === b.dataset.u);
    if (b.dataset.a === 'edit') { drawAccounts(data, { ...u, isNew: false }); window.scrollTo(0, 0); }
    if (b.dataset.a === 'copy') {
      const t = `Luyện Toán THCS\nLink: ${link}\nTên đăng nhập: ${u.username}\nMật khẩu: ${u.username} (nếu chưa đổi)`;
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Đã sao chép, dán vào Zalo để gửi.'), () => prompt('Sao chép nội dung này:', t));
    }
    if (b.dataset.a === 'reset' && confirm(`Đặt lại mật khẩu của ${u.username} thành "${u.username}"?`)) run(b, 'resetPassword', [u.username], 'Đã đặt lại mật khẩu.');
    if (b.dataset.a === 'del' && confirm(`Xoá tài khoản ${u.username}? Kết quả học vẫn giữ trong Sheet.`)) run(b, 'deleteUser', [u.username], 'Đã xoá tài khoản.');
  }));
}

/* ================= IN ĐỀ KIỂM TRA (in giấy / lưu PDF) =================
 * Trộn câu từ các bài đã chọn: phần I trắc nghiệm (4 phương án), phần II tự luận (mỗi bài 2 ý a, b),
 * chia điểm theo tỉ lệ (vd 60% – 40%), trang cuối là đáp án + hướng dẫn chấm. In bằng hộp in của trình duyệt
 * (chọn "Lưu dưới dạng PDF") nên công thức, hình vẽ giữ nét như trên màn hình và chạy được khi mất mạng. */
const PR_RATIO = [[100, '100% trắc nghiệm', 40, 0], [70, '70% trắc nghiệm – 30% tự luận', 28, 3], [60, '60% trắc nghiệm – 40% tự luận', 24, 4],
  [50, '50% trắc nghiệm – 50% tự luận', 20, 5], [0, '100% tự luận', 0, 8]];
const PR_MIX = [['co-ban', 'Cơ bản', [0.6, 0.3, 0.1], 'Nhiều câu dễ'], ['can-bang', 'Cân bằng', [0.4, 0.4, 0.2], 'Dễ – vừa – khó'], ['nang-cao', 'Nâng cao', [0.2, 0.4, 0.4], 'Nhiều câu khó']];
let PAPER = null; // đề vừa tạo: { o, tn, tl, code }
const prOpt = () => ({ grade: 6, codes: [], ratio: 60, nTN: 24, nTL: 4, mix: 'can-bang', title: 'ĐỀ KIỂM TRA', school: '', time: 90, key: true, lines: true, ...ls.get('inde', {}) });
// chỉ dùng làm tự luận câu có đáp án là số / biểu thức (có chữ số), không phải câu khái niệm hay "chọn ý nào"
const ansText = (q) => plain(q.opts[q.ans]);
const tlOK = (q) => !/nào|hình gì|là gì/.test(q.q) && /\d/.test(ansText(q));
const pts = (v) => dc(Math.round(v * 100) / 100, 2);
function dc(x, d) { return String(+(+x).toFixed(d)).replace('.', ','); }

function buildPaper(o) {
  const pool = SKILLS.filter((s) => o.codes.includes(s.code));
  if (!pool.length) throw new Error('Hãy chọn ít nhất một bài.');
  if (o.nTN + o.nTL < 1) throw new Error('Số câu trắc nghiệm và số bài tự luận đều bằng 0.');
  const W = (PR_MIX.find((m) => m[0] === o.mix) || PR_MIX[1])[2], seen = new Set();
  const levels = (n) => { const c = W.map((w) => Math.floor(w * n)); c[1] += n - c.reduce((a, b) => a + b, 0); return c.flatMap((k, i) => Array(k).fill(i + 1)); };
  let order = shuffle(pool.slice()), k = 0;
  const nextSkill = () => { if (k >= order.length) { order = shuffle(pool.slice()); k = 0; } return order[k++]; };
  const gen = (lv, forTL) => {
    for (let t = 0; t < 120; t++) {
      const s = nextSkill(); let q;
      try { q = make(s.code, lv); } catch (e) { continue; }
      if (seen.has(q.q) || (forTL && !tlOK(q))) continue;
      seen.add(q.q); return q;
    }
    return null;
  };
  const tn = levels(o.nTN).map((lv) => gen(lv, false)).filter(Boolean).sort((a, b) => a.lv - b.lv);
  const [la, lb] = o.mix === 'co-ban' ? [1, 2] : o.mix === 'nang-cao' ? [2, 3] : [2, 3], tl = [];
  for (let i = 0; i < o.nTL; i++) { const a = gen(la, true), b = gen(lb, true); const ys = [a, b].filter(Boolean); if (ys.length) tl.push(ys); }
  return { o, tn, tl, code: 100 + Math.floor(Math.random() * 900) };
}

function paperHTML(P) {
  const { o, tn, tl, code } = P, g = o.grade;
  const both = tn.length && tl.length, sTN = !tl.length ? 10 : !tn.length ? 0 : o.ratio / 10, sTL = 10 - sTN;
  const eTN = tn.length ? sTN / tn.length : 0, eTL = tl.length ? sTL / tl.length : 0;
  const cols = (q) => { const L = Math.max(...q.opts.map((x) => plain(x).length)); return L <= 14 ? 4 : L <= 34 ? 2 : 1; };
  const fig = (q) => (q.fig ? `<div class="pfig">${drawFig(q.fig)}</div>` : '');
  const lines = (n) => (o.lines ? `<div class="plines">${'<div></div>'.repeat(n)}</div>` : '');
  const stemTL = (q) => rich(q.q.replace(/\s+(là|bằng)$/, (m, w) => (/^[-−]?\d/.test(ansText(q)) ? ` ${w} bao nhiêu?` : w === 'là' ? ' là gì?' : ' bằng bao nhiêu?')));
  let h = `<div class="ph"><div><b>Lớp toán Thầy An / Cô Anh</b><div class="pmuted">ĐT: 0848.355.888 – 0917.800.365</div><div class="pmuted">Mã đề: <b>${code}</b></div></div>
    <div class="ph-r"><b>${esc(o.title || 'ĐỀ KIỂM TRA')}</b><div>Môn: ${/VÀO LỚP 10/i.test(o.title || '') ? 'Toán (thi tuyển sinh vào lớp 10)' : 'Toán ' + g}${both ? ` · ${o.ratio}% trắc nghiệm – ${100 - o.ratio}% tự luận` : ''}</div>
    <div class="pmuted">Thời gian làm bài: ${o.time} phút (không kể thời gian phát đề)</div></div></div>
    <div class="pname">Họ và tên: <span></span> Lớp: <span class="sm"></span> Điểm: <span class="sm"></span></div>`;
  if (tn.length) {
    h += `<h3 class="psec">PHẦN I. TRẮC NGHIỆM (${pts(sTN)} điểm)</h3><p class="pnote">Gồm ${tn.length} câu, mỗi câu ${pts(eTN)} điểm. Mỗi câu chỉ có một phương án đúng.</p>`;
    h += tn.map((q, i) => `<div class="pq"><b>Câu ${i + 1}.</b> ${rich(q.q)}${fig(q)}<div class="popts c${cols(q)}">${q.opts.map((x, j) => `<span><b>${'ABCD'[j]}.</b> ${rich(x)}</span>`).join('')}</div></div>`).join('');
    const rows = []; for (let i = 0; i < tn.length; i += 10) rows.push(tn.slice(i, i + 10).map((_, j) => i + j + 1));
    h += `<div class="pq"><p class="pnote"><b>Bảng trả lời phần trắc nghiệm</b> (ghi chữ cái A, B, C hoặc D):</p><table class="pans">${rows.map((r) => `<tr><th>Câu</th>${r.map((n) => `<td><b>${n}</b></td>`).join('')}</tr><tr><th>Chọn</th>${r.map(() => '<td></td>').join('')}</tr>`).join('')}</table></div>`;
  }
  if (tl.length) {
    h += `<h3 class="psec">PHẦN ${tn.length ? 'II' : 'I'}. TỰ LUẬN (${pts(sTL)} điểm)</h3><p class="pnote">Gồm ${tl.length} bài. Trình bày lời giải chi tiết.</p>`;
    h += tl.map((b, i) => `<div class="pq"><b>Bài ${i + 1}</b> (${pts(eTL)} điểm).${b.length > 1 ? b.map((q, j) => `<div class="pitem"><b>${'ab'[j]})</b> ${stemTL(q)}${fig(q)}${lines(4)}</div>`).join('') : ` ${stemTL(b[0])}${fig(b[0])}${lines(6)}`}</div>`).join('');
  }
  h += '<p class="pend">— HẾT —</p>';
  if (o.key) {
    h += `<div class="pkey"><h2>ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM</h2><p class="pcenter">${esc(o.title || 'ĐỀ KIỂM TRA')}${/VÀO LỚP 10/i.test(o.title || '') ? '' : ` · Toán ${g}`} · Mã đề ${code}</p>`;
    if (tn.length) {
      const rows = []; for (let i = 0; i < tn.length; i += 10) rows.push(tn.slice(i, i + 10).map((q, j) => [i + j + 1, 'ABCD'[q.ans]]));
      h += `<h3 class="psec">Phần I. Trắc nghiệm (mỗi câu ${pts(eTN)} điểm)</h3><table class="pans">${rows.map((r) => `<tr><th>Câu</th>${r.map(([n]) => `<td>${n}</td>`).join('')}</tr><tr><th>Đáp án</th>${r.map(([, a]) => `<td><b>${a}</b></td>`).join('')}</tr>`).join('')}</table>`;
      h += `<details class="pexp" open><summary>Lời giải tóm tắt phần trắc nghiệm</summary>${tn.map((q, i) => `<p><b>Câu ${i + 1} (${'ABCD'[q.ans]}).</b> ${rich(q.exp)}</p>`).join('')}</details>`;
    }
    if (tl.length) {
      h += `<h3 class="psec">Phần ${tn.length ? 'II' : 'I'}. Tự luận</h3>`;
      h += tl.map((b, i) => `<div class="pq"><b>Bài ${i + 1}</b> (${pts(eTL)} điểm)${b.map((q, j) => `<div class="pitem">${b.length > 1 ? `<b>${'ab'[j]})</b> ` : ''}${rich(q.exp)}<br><b>Đáp số:</b> ${rich(q.opts[q.ans])} <i class="pmuted">(${pts(eTL / b.length)} điểm)</i></div>`).join('')}</div>`).join('');
    }
    h += '</div>';
  }
  return h;
}

function printPage() {
  const o = prOpt(), save = () => ls.set('inde', o);
  if (!GRADES.includes(o.grade)) o.grade = GRADES[0];
  const list = SKILLS.filter((s) => s.grade === o.grade);
  setGrade(o.grade);
  view.innerHTML = `
  <h1>🖨️ In đề kiểm tra</h1>
  <p class="muted">Chọn bài, tỉ lệ trắc nghiệm – tự luận rồi bấm <b>Tạo đề</b>. Đề in ra giấy A4 hoặc lưu thành file PDF, có trang đáp án và hướng dẫn chấm riêng ở cuối.</p>
  <section class="card pad">
    <div class="grades" role="tablist" aria-label="Chọn lớp">${GRADES.map((x) => `
      <button role="tab" class="gtab" data-g="${x}" style="--gc:var(--g${x})" aria-selected="${x === o.grade}"><b>Toán ${x}</b><small>${SKILLS.filter((s) => s.grade === x).length} bài</small></button>`).join('')}</div>
    <p class="label">1. Chọn bài đưa vào đề <span class="muted small">(đã chọn <b id="prCnt">0</b>)</span>
      <button class="btn sm" id="prAll">Chọn hết</button> <button class="btn sm" id="prNone">Bỏ chọn</button></p>
    ${Object.entries(CHAPTERS[o.grade]).map(([ch, t]) => { const L = list.filter((s) => s.ch === ch); return L.length ? `
      <div class="prch"><button class="prch-h" data-ch="${ch}">Chương ${ch}. ${esc(t)}</button>
      <div class="prgrid">${L.map((s) => `<label class="prsk"><input type="checkbox" value="${s.code}" ${o.codes.includes(s.code) ? 'checked' : ''}> <span><small>${esc(s.bai)}</small> ${esc(s.name)}</span></label>`).join('')}</div></div>` : ''; }).join('')}
    <p class="label">2. Cấu trúc đề <button class="btn sm" id="prVao10" title="Chọn sẵn toàn bộ bài Toán 9, 100% tự luận, 120 phút">🎓 Mẫu đề thi thử vào 10</button></p>
    <div class="form two">
      <label>Tỉ lệ điểm<select id="prRatio">${PR_RATIO.map(([v, t]) => `<option value="${v}" ${v === o.ratio ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Thời gian làm bài<select id="prTime">${[15, 45, 60, 90, 120].map((m) => `<option ${m === o.time ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>Số câu trắc nghiệm<input id="prTN" type="number" min="0" max="60" value="${o.nTN}"></label>
      <label>Số bài tự luận (mỗi bài 2 ý a, b)<input id="prTL" type="number" min="0" max="10" value="${o.nTL}"></label>
      <label>Tên đề<input id="prTitle" value="${esc(o.title)}" placeholder="vd: ĐỀ KIỂM TRA GIỮA HỌC KÌ I"></label>
    </div>
    <div class="chips"><b class="rv-lb">Mức độ:</b>${PR_MIX.map(([v, t, , d]) => `<button class="chip${o.mix === v ? ' on' : ''}" data-mix="${v}" title="${d}">${t}</button>`).join('')}</div>
    <label class="check"><input type="checkbox" id="prKey" ${o.key ? 'checked' : ''}> Kèm trang đáp án và hướng dẫn chấm (trang riêng ở cuối)</label>
    <label class="check"><input type="checkbox" id="prLines" ${o.lines ? 'checked' : ''}> Chừa dòng kẻ để làm bài tự luận ngay trên đề</label>
    <div class="row"><button class="btn pri big" id="prMake">✨ Tạo đề</button>
      <span id="prActs" ${PAPER ? '' : 'hidden'}><button class="btn pri" id="prPrint">🖨️ In / Lưu PDF</button> <button class="btn" id="prAgain">🔄 Đổi đề khác</button></span></div>
    <p class="muted small">Bấm <b>In / Lưu PDF</b> rồi chọn máy in, hoặc chọn <b>Lưu dưới dạng PDF</b> để được file PDF. Trên iPhone: bấm nút Chia sẻ của hộp in rồi Lưu vào Tệp.</p>
  </section>
  <section class="card pad prprev"><div class="paper" id="paper">${PAPER && PAPER.o.grade === o.grade ? paperHTML(PAPER) : '<p class="muted center">Chọn bài rồi bấm “Tạo đề”, bản xem trước hiện ở đây.</p>'}</div></section>`;
  const boxes = $$('.prsk input'), cnt = () => { o.codes = boxes.filter((b) => b.checked).map((b) => b.value).concat(o.codes.filter((c) => !c.startsWith(o.grade + '-'))); $('#prCnt').textContent = boxes.filter((b) => b.checked).length; save(); };
  cnt();
  boxes.forEach((b) => (b.onchange = cnt));
  $('#prAll').onclick = () => { boxes.forEach((b) => (b.checked = true)); cnt(); };
  $('#prNone').onclick = () => { boxes.forEach((b) => (b.checked = false)); cnt(); };
  $$('.prch-h').forEach((h) => (h.onclick = () => { const bs = $$('input', h.nextElementSibling), on = !bs.every((b) => b.checked); bs.forEach((b) => (b.checked = on)); cnt(); }));
  $$('[data-g]').forEach((b) => (b.onclick = () => { o.grade = +b.dataset.g; save(); printPage(); }));
  $$('[data-mix]').forEach((b) => (b.onclick = () => { o.mix = b.dataset.mix; save(); $$('[data-mix]').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('#prRatio').onchange = (e) => { const r = PR_RATIO.find((x) => x[0] === +e.target.value); o.ratio = r[0]; o.nTN = r[2]; o.nTL = r[3]; $('#prTN').value = r[2]; $('#prTL').value = r[3]; save(); };
  const num = (id, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+$(id).value || 0)));
  const read = () => { o.nTN = num('#prTN', 0, 60); o.nTL = num('#prTL', 0, 10); o.time = +$('#prTime').value; o.title = $('#prTitle').value.trim(); o.key = $('#prKey').checked; o.lines = $('#prLines').checked; save(); };
  ['#prTN', '#prTL', '#prTime', '#prTitle', '#prKey', '#prLines'].forEach((id) => ($(id).onchange = read));
  const make1 = () => {
    read();
    try { PAPER = buildPaper({ ...o, codes: o.codes.filter((c) => c.startsWith(o.grade + '-')) }); } catch (e) { toast(e.message, true); return; }
    $('#paper').innerHTML = paperHTML(PAPER); $('#prActs').hidden = false;
    const want = o.nTL, got = PAPER.tl.length;
    toast(got < want ? `Đã tạo đề. Các bài đã chọn chỉ đủ ${got} bài tự luận, hãy chọn thêm bài.` : 'Đã tạo đề, xem trước bên dưới.', got < want);
    $('#paper').scrollIntoView({ behavior: 'smooth' });
  };
  $('#prMake').onclick = make1;
  $('#prVao10').onclick = () => {
    Object.assign(o, { grade: 9, codes: SKILLS.filter((s) => s.grade === 9).map((s) => s.code), ratio: 0, nTN: 0, nTL: 5, mix: 'can-bang',
      title: 'ĐỀ THI THỬ VÀO LỚP 10 – MÔN TOÁN', time: 120, key: true });
    save(); printPage(); toast('Đã chọn mẫu đề thi thử vào 10: toàn bộ Toán 9, 5 bài tự luận, 120 phút. Có thể chỉnh lại rồi bấm Tạo đề.');
  };
  if ($('#prAgain')) $('#prAgain').onclick = make1;
  $('#prPrint').onclick = () => {
    if (!PAPER) return;
    let area = $('#printArea'); if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
    area.innerHTML = `<div class="paper">${$('#paper').innerHTML}</div>`;
    const t0 = document.title; document.title = `De_Toan${PAPER.o.grade}_ma${PAPER.code}`;
    setTimeout(() => { try { window.print(); } catch (e) { toast('Không mở được hộp in.', true); } document.title = t0; }, 150);
  };
}

/* ================= ĐIỀU HƯỚNG ================= */
let navSeq = 0; // tăng mỗi lần đổi trang; trang chờ máy chủ chỉ vẽ nếu số này chưa đổi
function route() {
  navSeq++;
  const [name = '', arg = ''] = (location.hash || '#/').replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (name !== 'luyen' || !Q) Q = null;
  navActive();
  setGrade(null);
  window.scrollTo(0, 0);
  expiredLocal();
  chrome();
  if (mustLogin()) { if (name !== 'dang-nhap') history.replaceState(null, '', '#/dang-nhap'); return loginPage(); }
  if (name === 'luyen') return practice(arg);
  if (name === 'tien-bo') return progress(arg);
  if (name === 'dang-nhap') return SERVER_ON ? loginPage() : home();
  if (name === 'ca-nhan') return profile();
  if (name === 'tai-khoan') return accounts();
  if (name === 'duyet') return reviewPage();
  if (name === 'in-de') return printPage();
  home();
}

/* ---------------- đồng hồ làm bài + hẹn giờ học (lưu trên máy này) ---------------- */
const mmss = (s) => { s = Math.max(0, Math.floor(s)); return `${z2(Math.floor(s / 60))}:${z2(s % 60)}`; };
let TMR = ls.get('timer', null);
function dialog(html) {
  const d = document.createElement('div');
  d.className = 'dlg'; d.innerHTML = `<div class="dlg-card" role="dialog" aria-modal="true">${html}</div>`;
  d.onclick = (e) => { if (e.target === d) d.remove(); };
  $$('.dlg').forEach((x) => x.remove());
  document.body.appendChild(d);
  return d;
}
function setTimer(min) {
  TMR = min ? { end: Date.now() + min * 60000, min } : null;
  ls.set('timer', TMR);
  $$('.dlg').forEach((x) => x.remove());
  tick();
  toast(min ? `Đã hẹn ${min} phút học ⏰` : 'Đã tắt hẹn giờ');
}
function openTimer() {
  const d = dialog(`<h2>⏰ Hẹn giờ học</h2>
    <p class="muted">Chọn thời gian học. Hết giờ, app sẽ báo để bạn dừng lại nghỉ ngơi.</p>
    <div class="timer-opts">${[15, 20, 30, 45, 60, 90].map((m) => `<button class="btn${TMR && TMR.min === m ? ' pri' : ''}" data-m="${m}">${m} phút</button>`).join('')}</div>
    <div class="row center">${TMR ? '<button class="btn danger" data-m="0">⏹ Tắt hẹn giờ</button>' : ''}<button class="btn" data-x>Đóng</button></div>`);
  $$('[data-m]', d).forEach((b) => (b.onclick = () => setTimer(+b.dataset.m)));
  $('[data-x]', d).onclick = () => d.remove();
}
/** Hết giờ: "Nghỉ thôi" thì lượt đang làm dở được chấm và lưu theo các câu đã làm. */
function timeUp() {
  const min = TMR.min;
  TMR = null; ls.set('timer', null); tick();
  const d = dialog(`<div class="center"><div class="dlg-ic">⏰</div><h2>Hết giờ học rồi!</h2>
    <p>Bạn đã học đủ <b>${min} phút</b>. Hãy dừng lại nghỉ ngơi nhé.</p>
    <div class="row center"><button class="btn pri" data-rest>✅ Nghỉ thôi</button><button class="btn" data-more>⏳ Học thêm 10 phút</button></div></div>`);
  $('[data-rest]', d).onclick = () => {
    d.remove();
    if (Q) {
      const done = Q.i + (Q.picked >= 0 ? 1 : 0);
      if (done > 0) { Q.n = done; finish(); return; }
      Q = null;
    }
    if ((location.hash || '#/') === '#/') route(); else location.hash = '#/';
  };
  $('[data-more]', d).onclick = () => setTimer(10);
  try { navigator.vibrate && navigator.vibrate([300, 150, 300]); } catch (e) { /* bỏ qua */ }
}
function tick() {
  const c = $('#qClock');
  if (c && Q) c.textContent = '⏱ ' + mmss((Date.now() - Q.t0) / 1000);
  const b = $('#timerBtn');
  if (!TMR || !TMR.end) { b.classList.remove('on', 'warn'); $('#timerTxt').textContent = 'Hẹn giờ'; return; }
  const left = TMR.end - Date.now();
  if (left <= 0) {
    if (left < -10 * 60000) { TMR = null; ls.set('timer', null); return tick(); }   // hết giờ từ lâu (app đã đóng) thì thôi không báo
    return timeUp();
  }
  $('#timerTxt').textContent = mmss(left / 1000);
  b.classList.add('on'); b.classList.toggle('warn', left < 60000);
}
$('#timerBtn').onclick = openTimer;
setInterval(tick, 1000);
tick();

document.addEventListener('keydown', (e) => {
  if (!Q || e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const k = '1234'.indexOf(e.key) >= 0 ? '1234'.indexOf(e.key) : 'abcd'.indexOf(e.key.toLowerCase());
  if (Q.picked < 0 && k >= 0 && e.key.length === 1) { e.preventDefault(); answer(k); }
});

// Giao diện sáng / tối
const applyTheme = (t) => { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; };
applyTheme(ls.get('theme', ''));
$('#theme').onclick = () => {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  const t = dark ? 'light' : 'dark'; ls.set('theme', t); applyTheme(t);
};

window.addEventListener('hashchange', route);
// bấm lại đúng mục đang mở (hash không đổi) thì vẫn vẽ lại trang đó
$$('.nav a, .brand').forEach((a) => a.addEventListener('click', () => {
  if (a.getAttribute('href') === (location.hash || '#/')) { Q = null; route(); }
}));
window.addEventListener('online', () => { foot(); flush(); });
window.addEventListener('offline', foot);
chrome();
route();
flush();
verifySession();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const hadSW = !!navigator.serviceWorker.controller;
  let reg = null;
  const check = () => { if (reg && navigator.onLine !== false) reg.update().catch(() => {}); };
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => { reg = r; check(); }).catch(() => {});
  // Hỏi bản mới khi quay lại tab app và cứ 5 phút một lần (tab mở lâu vẫn được cập nhật).
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('online', check);
  setInterval(check, 5 * 60 * 1000);
  // Có phiên bản mới vừa nhận quyền điều khiển trang → tải lại để hiện bản mới
  // (đang làm bài dở thì chờ làm xong lượt rồi mới tải lại, để khỏi mất câu đang làm).
  let pending = false;
  const doReload = () => { try { sessionStorage.setItem('thcs.updated', '1'); } catch (e) { /* bỏ qua */ } location.reload(); };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadSW || pending) return;
    pending = true;
    if (Q && Q.i > 0) {
      toast('Đã có phiên bản mới, sẽ cập nhật khi bạn làm xong lượt này.');
      const t = setInterval(() => { if (!Q) { clearInterval(t); doReload(); } }, 2000);
    } else doReload();
  });
  try { if (sessionStorage.getItem('thcs.updated')) { sessionStorage.removeItem('thcs.updated'); setTimeout(() => toast('Đã cập nhật phiên bản mới ✨'), 400); } } catch (e) { /* bỏ qua */ }
}
