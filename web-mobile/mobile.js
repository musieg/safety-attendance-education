const API_URL = '../api';
// Optional direct-upload channel for large signature dataURLs (~1.4MB), for
// deployments whose reverse proxy/CDN cannot carry bodies that large.
// Default: same-origin relative API (no configuration needed).
// To use a direct origin instead, set e.g.:
//   const DIRECT_API_URL = 'https://direct.example.com/api';
// and start the server with CORS_ORIGIN set to this page's origin.
// Auth still works cross-origin: the token travels in the JSON body, not a cookie.
const DIRECT_API_URL = API_URL;

const M = {
  token: localStorage.getItem('safe_m_token') || '',
  user: JSON.parse(localStorage.getItem('safe_m_user') || 'null'),
  loginType: 'password',
  sites: [],
  siteId: '',
  gps: null, // { lat, lng, coordType: 'wgs84', inFence, distanceMeters, reason }
  todayData: null,
  punchedInToday: false, // 当日是否已上班打卡（打卡门禁：打卡 → 安全教育 → 交底签认）
  punchPhoto: '',
  activeCourse: null,
  eduCountdown: 0,
  eduTimer: null,
  activeBriefing: null,
  draftSig: '',
  drawing: false,
  hasStroke: false,
  signScale: 2, // 签名画布当前清晰度倍率（sizeSignCanvas 计算，≤2 且总像素有上限）
  signMode: 'briefing', // 'briefing' | 'confirm'：签名板提交后写回哪张单
  myConfirmations: [],
  activeConfirm: null,
  confirmDraftSig: '',
};

const $ = (id) => document.getElementById(id);
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function toast(msg) { const el = $('mToast'); el.textContent = msg; el.classList.remove('hidden'); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), 2400); }

async function api(action, params = {}) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, token: M.token, ...params }),
  });
  const data = await res.json();
  if (data.code === 401 && action !== 'login') { logout(); throw new Error(data.message); }
  return data;
}
// Same as api() but posts to the direct channel (see DIRECT_API_URL above).
// Used only for signature submissions, whose dataURL bodies are large.
async function apiDirect(action, params = {}) {
  const res = await fetch(DIRECT_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ action, token: M.token, ...params }),
  });
  const data = await res.json();
  if (data.code === 401 && action !== 'login') { logout(); throw new Error(data.message); }
  return data;
}

// ==================== Login ====================
document.querySelectorAll('.seg').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.seg').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    M.loginType = b.dataset.ltype;
    $('mPwdBox').classList.toggle('hidden', M.loginType !== 'password');
    $('mSmsBox').classList.toggle('hidden', M.loginType !== 'sms');
  });
});

$('mSendSmsBtn').addEventListener('click', async () => {
  const phone = $('mPhone').value.trim();
  if (!phone) return toast('请输入手机号');
  const res = await api('sendSmsCode', { phone });
  if (res.code === 0 && res.data && res.data.demoCode) $('mSmsCode').value = res.data.demoCode;
  toast(res.message || '已发送');
});

$('mLoginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('mLoginErr').classList.add('hidden');
  const payload = M.loginType === 'sms'
    ? { loginType: 'sms', phone: $('mPhone').value.trim(), smsCode: $('mSmsCode').value.trim(), client: 'mobile' }
    : { loginType: 'password', account: $('mAccount').value.trim(), password: $('mPwd').value, client: 'mobile' };
  const res = await api('login', payload);
  if (res.code !== 0) {
    $('mLoginErr').textContent = res.message || '登录失败';
    $('mLoginErr').classList.remove('hidden');
    return;
  }
  M.token = res.data.token;
  M.user = res.data.user;
  localStorage.setItem('safe_m_token', M.token);
  localStorage.setItem('safe_m_user', JSON.stringify(M.user));
  enterMain();
});

function logout() {
  M.token = ''; M.user = null;
  localStorage.removeItem('safe_m_token'); localStorage.removeItem('safe_m_user');
  $('vMain').classList.add('hidden'); $('vLogin').classList.remove('hidden');
}
$('mLogoutBtn').addEventListener('click', logout);

// ==================== Main & GPS ====================
async function enterMain() {
  $('vLogin').classList.add('hidden');
  $('vMain').classList.remove('hidden');
  $('uTitle').textContent = `${M.user.name}（${M.user.jobType || '员工'}）`;
  $('uMeta').textContent = `${M.user.department || ''} ${M.user.teamName || ''} · ${M.user.phone}`;

  const sRes = await api('listSites');
  M.sites = (sRes.data && sRes.data.sites) || [];
  $('siteSelect').innerHTML = M.sites.map((s) => `<option value="${s._id}">${esc(s.siteName)}</option>`).join('');
  M.siteId = M.sites[0] ? M.sites[0]._id : '';
  updateSiteOptionsUi();
  await refreshGps();
  await loadTodayStatus();
}

$('siteSelect').addEventListener('change', async () => {
  M.siteId = $('siteSelect').value;
  updateSiteOptionsUi();
  await refreshGps();
  await loadTodayStatus();
});

function currentSite() { return M.sites.find((s) => s._id === M.siteId) || null; }

function updateSiteOptionsUi() {
  const site = currentSite();
  $('photoBox').classList.toggle('hidden', !(site && site.requirePhoto));
  $('outsideBox').classList.toggle('hidden', !(site && site.allowOutsideField));
}

async function refreshGps() {
  const el = $('gpsStatus');
  el.className = 'gps-status';
  el.textContent = '正在获取 GPS 定位并核验电子围栏...';
  if (!navigator.geolocation) {
    el.className = 'gps-status fail';
    el.textContent = '当前浏览器不支持定位（请使用 HTTPS 访问）';
    return;
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const res = await api('checkLocation', { siteId: M.siteId, lat, lng, coordType: 'wgs84' });
        if (res.code === 0) {
          M.gps = { ...res.data, lat, lng, coordType: 'wgs84' };
          el.className = `gps-status ${res.data.inFence ? 'ok' : 'fail'}`;
          el.textContent = res.data.reason;
        }
        resolve();
      },
      () => {
        el.className = 'gps-status fail';
        el.textContent = '定位获取失败：请确认已通过 HTTPS 访问并允许浏览器定位权限';
        resolve();
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });
}
$('locBtn').addEventListener('click', refreshGps);

document.querySelectorAll('.mtab').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.mtab').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    document.querySelectorAll('.mpanel').forEach((p) => p.classList.toggle('hidden', p.id !== `mtab-${b.dataset.mtab}`));
    if (b.dataset.mtab === 'confirm') loadMyConfirmations();
  });
});

async function loadTodayStatus() {
  const res = await api('getMyTodayStatus', { siteId: M.siteId });
  if (res.code !== 0) return;
  M.todayData = res.data;

  // Today punches
  const punches = res.data.myPunches || [];
  $('todayPunchesList').innerHTML = punches.length
    ? punches.map((p) => `<div class="list-row"><span>${p.punchType === 'in' ? '上班' : '下班'} · ${esc(p.punchHHMM)} (${p.distanceMeters}m)${p.isEffective === false ? ' <span style="color:#94A3B8;font-size:12px;">已更新</span>' : ''}</span><span class="badge ${p.inFence ? 'ok' : 'warn'}">${p.inFence ? '围栏内' : '外勤'}</span></div>`).join('')
    : '<div style="color:#64748B;font-size:13px;">今日暂无打卡记录</div>';

  // 上班每天仅限一次：已打卡则禁用上班按钮并显示时间；下班可多次，显示最后一次时间
  const inPunch = punches.find((p) => p.punchType === 'in');
  const outPunches = punches.filter((p) => p.punchType === 'out');
  const lastOut = outPunches.length ? outPunches.reduce((a, b) => (b.punchTime > a.punchTime ? b : a)) : null;
  $('punchInBtn').disabled = !!inPunch;
  $('inTimeHint').textContent = inPunch ? `已打卡 ${inPunch.punchHHMM}` : '点击打卡';
  $('outTimeHint').textContent = lastOut ? `最后一次 ${lastOut.punchHHMM}` : '点击打卡';

  // 打卡门禁（2026-12-11）：未完成今日上班打卡时，安全教育与交底签认均不可进行。
  // 顺序：上班打卡 → 班前安全教育 → 安全交底签认。只认当日有效的上班打卡。
  const punchedIn = punches.some((p) => p.punchType === 'in' && p.isEffective !== false);
  M.punchedInToday = punchedIn;

  // Courses
  const courses = res.data.courses || [];
  $('punchGateBannerEdu').classList.toggle('hidden', punchedIn || !courses.some((c) => !c.completed));
  $('coursesList').innerHTML = courses.length
    ? courses.map((c) => `
      <div class="card">
        <div class="row between" style="margin-bottom:6px;">
          <strong>${esc(c.title)}</strong>
          <span class="badge ${c.completed ? 'ok' : 'warn'}">${c.completed ? '已完成' : '待学习'}</span>
        </div>
        <div style="font-size:12px;color:#64748B;margin-bottom:10px;">最低阅读 ${c.minReadSeconds || 0} 秒 · 测验 ${(c.quizQuestions || []).length} 题</div>
        <button class="btn ${c.completed ? 'ghost' : 'primary'} sm" onclick="openCourse('${c._id}')" ${!c.completed && !punchedIn ? 'disabled' : ''}>${c.completed ? '再次查看' : '开始安全学习'}</button>
      </div>`).join('')
    : '<div class="card">今日暂无安全教育任务</div>';

  // Briefings + Gate
  const blocked = res.data.requireEduBeforeBriefing && !res.data.allCoursesDone;
  const briefings = res.data.briefings || [];
  $('punchGateBanner').classList.toggle('hidden', punchedIn || !briefings.some((b) => !b.signed));
  $('gateBanner').classList.toggle('hidden', !punchedIn || !blocked);
  $('briefingsList').innerHTML = briefings.length
    ? briefings.map((b) => `
      <div class="card">
        <div class="row between" style="margin-bottom:6px;">
          <strong>${esc(b.title)}</strong>
          <span class="badge ${b.signed ? 'ok' : 'warn'}">${b.signed ? '已签认' : '待签认'}</span>
        </div>
        <div style="font-size:12px;color:#64748B;margin-bottom:10px;">${esc(b.targetDate || 'ALL')} · ${b.signed ? '已签认' : '待签认'}</div>
        <button class="btn ${b.signed ? 'ghost' : 'primary'} sm" onclick="openBriefing('${b._id}')" ${!b.signed && (blocked || !punchedIn) ? 'disabled' : ''}>${b.signed ? '查看已签凭证' : '阅读并手写签认'}</button>
      </div>`).join('')
    : '<div class="card">今日暂无安全交底书</div>';
}

// ==================== Punch ====================
$('punchPhotoInput').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = (ev) => {
    M.punchPhoto = ev.target.result;
    $('punchPhotoPreview').src = M.punchPhoto;
    $('punchPhotoPreview').classList.remove('hidden');
  };
  r.readAsDataURL(f);
});

async function doPunch(punchType) {
  if (!M.gps) { await refreshGps(); if (!M.gps) return toast('请先允许 GPS 定位'); }
  const res = await api('punchAttendance', {
    siteId: M.siteId, punchType, lat: M.gps.lat, lng: M.gps.lng, coordType: 'wgs84',
    outsideReason: $('outsideReason').value.trim(), photoDataUrl: M.punchPhoto,
  });
  toast(res.message || '操作完成');
  if (res.code === 0) { M.punchPhoto = ''; $('punchPhotoPreview').classList.add('hidden'); loadTodayStatus(); }
}
$('punchInBtn').addEventListener('click', () => doPunch('in'));
$('punchOutBtn').addEventListener('click', () => doPunch('out'));

// ==================== Safety Education Modal ====================
window.openCourse = (id) => {
  const c = (M.todayData.courses || []).find((x) => x._id === id);
  if (!c) return;
  if (!c.completed && !M.punchedInToday) return toast('请先完成今日上班打卡，再进行班前安全教育');
  M.activeCourse = c;
  $('eduTitle').textContent = c.title;
  $('eduBody').textContent = c.contentBody;
  const qs = c.quizQuestions || [];
  $('eduQuizBox').innerHTML = qs.map((q, qi) => {
    const type = q.type || 'single';
    const typeLabel = type === 'multiple' ? '多选' : (type === 'judge' ? '判断' : '单选');
    const inputType = type === 'multiple' ? 'checkbox' : 'radio';
    return `
    <div class="quiz-item">
      <div><strong>测验 ${qi + 1}（${typeLabel}）：</strong>${esc(q.question)}</div>
      ${(q.options || []).map((opt, oi) => `<label class="quiz-opt"><input type="${inputType}" name="q_${qi}" value="${oi}" /><span>${esc(opt)}</span></label>`).join('')}
      ${type === 'multiple' ? '<div style="font-size:12px;color:#64748B;">多选：请勾选全部正确答案</div>' : ''}
    </div>`;
  }).join('');

  clearInterval(M.eduTimer);
  M.eduCountdown = c.completed ? 0 : (Number(c.minReadSeconds) || 0);
  const btn = $('eduSubmitBtn');
  const tick = () => {
    if (M.eduCountdown <= 0) {
      btn.disabled = false;
      btn.textContent = c.completed ? '已完成学习' : '确认定位并完成安全教育';
      clearInterval(M.eduTimer);
    } else {
      btn.disabled = true;
      btn.textContent = `请认真阅读安全内容（剩余 ${M.eduCountdown} 秒）`;
      M.eduCountdown -= 1;
    }
  };
  tick();
  if (M.eduCountdown > 0) M.eduTimer = setInterval(tick, 1000);
  $('eduModal').classList.remove('hidden');
};
window.closeEduModal = () => { clearInterval(M.eduTimer); $('eduModal').classList.add('hidden'); };

$('eduSubmitBtn').addEventListener('click', async () => {
  if (!M.activeCourse) return;
  if (!M.gps) { await refreshGps(); if (!M.gps) return toast('请先获取 GPS 定位'); }
  const qs = M.activeCourse.quizQuestions || [];
  const answers = qs.map((q, qi) => {
    const type = (q && q.type) || 'single';
    if (type === 'multiple') {
      return Array.from(document.querySelectorAll(`input[name="q_${qi}"]:checked`)).map((el) => Number(el.value));
    }
    const chk = document.querySelector(`input[name="q_${qi}"]:checked`);
    return chk ? Number(chk.value) : -1;
  });
  const res = await api('completeSafetyEdu', {
    courseId: M.activeCourse._id, siteId: M.siteId,
    durationSeconds: Number(M.activeCourse.minReadSeconds) || 15,
    answers, lat: M.gps.lat, lng: M.gps.lng, coordType: 'wgs84',
  });
  toast(res.message);
  if (res.code === 0) { closeEduModal(); loadTodayStatus(); }
});

// ==================== Briefing & Fullscreen Sign Pad ====================
window.openBriefing = (id) => {
  const b = (M.todayData.briefings || []).find((x) => x._id === id);
  if (!b) return;
  if (!b.signed && !M.punchedInToday) return toast('请先完成今日上班打卡，再进行安全交底签认');
  M.activeBriefing = b;
  M.draftSig = b.signRecord ? b.signRecord.signatureDataUrl : '';
  $('brTitle').textContent = b.title;
  $('brBody').textContent = b.contentBody;
  $('brAgree').checked = b.signed;
  $('brAgree').disabled = b.signed;
  $('brSubmitBtn').classList.toggle('hidden', b.signed);
  if (M.draftSig) {
    $('brSigPreview').src = M.draftSig;
    $('brSigPreview').classList.remove('hidden');
    $('brSigHint').classList.add('hidden');
  } else {
    $('brSigPreview').classList.add('hidden');
    $('brSigHint').classList.remove('hidden');
  }
  $('briefModal').classList.remove('hidden');
};
window.closeBriefModal = () => $('briefModal').classList.add('hidden');

// 签名画布 backing store 上限：总像素不超过 3MP、单边不超过 4096px，
// 避免高 DPR 大屏手机上超大位图耗尽内存（微信 X5 / iOS WKWebView 对超大 canvas 很敏感）。
// 清晰度倍率 = min(2, sqrt(上限/布局像素))，存在 M.signScale 供 signCtx 使用。
const SIGN_MAX_PIXELS = 3000000;
const SIGN_MAX_SIDE = 4096;
function signScaleFor(w, h) {
  let s = 2;
  const px = w * h;
  if (px > 0) s = Math.min(s, Math.sqrt(SIGN_MAX_PIXELS / px));
  s = Math.min(s, SIGN_MAX_SIDE / Math.max(w, h));
  return Math.max(s, 1);
}

// 返回按当前清晰度倍率配置好的签名画布 context（setTransform 幂等，可反复调用）
function signCtx() {
  const canvas = $('signCanvas');
  const ctx = canvas.getContext('2d');
  const s = M.signScale || 2;
  ctx.setTransform(s, 0, 0, s, 0, 0);
  ctx.strokeStyle = '#14181F';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  return ctx;
}

// 按画布当前布局尺寸初始化（清晰度倍率见 signScaleFor）；尺寸变化时尽量保留已画内容
function sizeSignCanvas() {
  const canvas = $('signCanvas');
  const w = canvas.offsetWidth, h = canvas.offsetHeight;
  if (!w || !h) return;
  const s = signScaleFor(w, h);
  let bw = Math.round(w * s), bh = Math.round(h * s);
  // 四舍五入可能让总像素略超上限，再按比例压一次，保证不超过上限
  if (bw * bh > SIGN_MAX_PIXELS) {
    const k = Math.sqrt(SIGN_MAX_PIXELS / (bw * bh));
    bw = Math.max(1, Math.floor(bw * k));
    bh = Math.max(1, Math.floor(bh * k));
  }
  if (canvas.width === bw && canvas.height === bh && M.signScale === s) return; // 尺寸未变，不重置
  M.signScale = s;
  let saved = null;
  if (M.hasStroke) { try { saved = canvas.toDataURL('image/png'); } catch (_) {} }
  canvas.width = bw;
  canvas.height = bh;
  const ctx = signCtx();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  if (saved) {
    const img = new Image();
    img.onload = () => { const c2 = signCtx(); c2.drawImage(img, 0, 0, w, h); };
    img.src = saved;
  }
}

window.openSignPad = (mode) => {
  M.signMode = mode === 'confirm' ? 'confirm' : 'briefing';
  if (M.signMode === 'briefing' && M.activeBriefing && M.activeBriefing.signed) return;
  const overlay = $('signPadOverlay');
  overlay.classList.remove('hidden');
  M.hasStroke = false;
  // 横屏只用 CSS 旋转实现，绝不调 requestFullscreen / screen.orientation.lock：
  // 微信内置浏览器（iOS WKWebView、安卓 X5 内核）基本不支持这两个接口，调用会直接崩溃；
  // 原生锁定在普通浏览器里也没有额外收益，CSS 旋转已验证可用。
  if (window.innerHeight > window.innerWidth) overlay.classList.add('landscape-css');
  // 待旋转生效后再按实际尺寸初始化画布（同步先定一次，rAF 后再按旋转后尺寸定一次）
  sizeSignCanvas();
  requestAnimationFrame(() => requestAnimationFrame(() => sizeSignCanvas()));

  const canvas = $('signCanvas');
  const getPt = (e) => {
    const r = canvas.getBoundingClientRect();
    const t = e.touches ? e.touches[0] : e;
    if (overlay.classList.contains('landscape-css')) {
      // CSS 旋转 90° 后画布本地 x 轴指向屏幕下方、y 轴指向屏幕左方，需换算回本地坐标，
      // 否则笔画落在错误位置且大部分被裁出画布（上一版截图已证实：斜线只剩左上角一小段）
      return { x: t.clientY - r.top, y: r.right - t.clientX };
    }
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  };
  canvas.onpointerdown = (e) => { M.drawing = true; M.hasStroke = true; const p = getPt(e); const ctx = signCtx(); ctx.beginPath(); ctx.moveTo(p.x, p.y); };
  canvas.onpointermove = (e) => { if (!M.drawing) return; const p = getPt(e); const ctx = signCtx(); ctx.lineTo(p.x, p.y); ctx.stroke(); };
  canvas.onpointerup = () => { M.drawing = false; };
  canvas.onpointerleave = () => { M.drawing = false; };
};

// 签名板打开期间，屏幕旋转/尺寸变化时重定画布尺寸（保留已画内容）；resize 做防抖，避免连续触发反复重建画布
let signResizeT = null;
window.addEventListener('resize', () => {
  if ($('signPadOverlay').classList.contains('hidden')) return;
  if (signResizeT) return;
  signResizeT = setTimeout(() => { signResizeT = null; if (!$('signPadOverlay').classList.contains('hidden')) sizeSignCanvas(); }, 120);
});
window.addEventListener('orientationchange', () => { if ($('signPadOverlay').classList.contains('hidden')) return; setTimeout(() => sizeSignCanvas(), 150); });

window.clearPad = () => {
  const canvas = $('signCanvas');
  const ctx = signCtx();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.offsetWidth, canvas.offsetHeight);
  M.hasStroke = false;
};
window.closeSignPad = () => {
  $('signPadOverlay').classList.add('hidden');
  $('signPadOverlay').classList.remove('landscape-css');
};
window.confirmPad = () => {
  if (!M.hasStroke) return toast('请先手写签名');
  const sig = $('signCanvas').toDataURL('image/png');
  if (M.signMode === 'confirm') {
    M.confirmDraftSig = sig;
    $('cfSigPreview').src = sig;
    $('cfSigPreview').classList.remove('hidden');
    $('cfSigHint').classList.add('hidden');
  } else {
    M.draftSig = sig;
    $('brSigPreview').src = sig;
    $('brSigPreview').classList.remove('hidden');
    $('brSigHint').classList.add('hidden');
  }
  closeSignPad();
};

$('brSubmitBtn').addEventListener('click', async () => {
  if (!$('brAgree').checked) return toast('请先勾选同意遵守安全技术交底要求');
  if (!M.draftSig) return toast('请先点击签名区完成全屏手写签名');
  if (!M.gps) { await refreshGps(); if (!M.gps) return toast('请先获取 GPS 定位'); }
  // Signature upload uses the (optional) direct channel — see DIRECT_API_URL.
  const res = await apiDirect('signBriefing', {
    briefingId: M.activeBriefing._id, siteId: M.siteId,
    signatureDataUrl: M.draftSig, lat: M.gps.lat, lng: M.gps.lng, coordType: 'wgs84',
  });
  toast(res.message);
  if (res.code === 0) { closeBriefModal(); loadTodayStatus(); }
});

// ==================== Attendance Confirmation Signing (mobile) ====================
async function loadMyConfirmations() {
  const res = await api('getMyPendingConfirmations', {});
  if (res.code !== 0) return;
  M.myConfirmations = res.data.confirmations || [];
  $('confirmList').innerHTML = M.myConfirmations.length ? M.myConfirmations.map((c) => {
    const s = (c.myRow && c.myRow.stats) || {};
    return `
    <div class="card">
      <div class="row between" style="margin-bottom:6px;">
        <strong>${esc(c.teamName)} · ${esc(c.yearMonth)}</strong>
        <span class="badge ${c.signed ? 'ok' : 'warn'}">${c.signed ? '已签字' : '待签字'}</span>
      </div>
      <div style="font-size:12px;color:#64748B;margin-bottom:10px;">${esc(c.departmentName || '')} · 出勤 ${s['出勤统计'] || 0} 天 · 迟到 ${s['迟到'] || 0} · 早退 ${s['早退'] || 0} · 旷工 ${s['旷工'] || 0} · 加班 ${s['加班'] || 0}</div>
      <button class="btn ${c.signed ? 'ghost' : 'primary'} sm" onclick="openConfirm('${c._id}')">${c.signed ? '查看已签确认' : '查看并签字确认'}</button>
    </div>`;
  }).join('') : '<div class="card">暂无待签字确认的考勤表</div>';
}
window.openConfirm = (id) => {
  const c = (M.myConfirmations || []).find((x) => x._id === id);
  if (!c) return;
  M.activeConfirm = c;
  M.confirmDraftSig = (c.myRow && c.myRow.signature) || '';
  $('cfTitle').textContent = `${c.teamName} · ${c.yearMonth} 签到确认`;
  $('cfMeta').textContent = `${c.departmentName || ''} · ${c.status === 'completed' ? '已完成（全员已签）' : '待签字确认'} · 请核对自己的考勤，确认无误后手写签字`;
  const ym = c.yearMonth;
  const [yy, mm] = ym.split('-').map(Number);
  const daysInMonth = new Date(yy, mm, 0).getDate();
  let grid = '';
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${ym}-${String(d).padStart(2, '0')}`;
    const m = (c.myRow.marks && c.myRow.marks[date]) || '';
    grid += `<div class="cf-cell"><span class="cf-day">${d}</span><span class="cf-mark ${m === '旷' ? 'bad' : ((m === '迟' || m === '早') ? 'warnm' : '')}">${esc(m) || '-'}</span></div>`;
  }
  $('cfMarks').innerHTML = grid;
  const s = c.myRow.stats || {};
  $('cfStats').innerHTML = `出勤 ${s['出勤统计'] || 0} 天 · 加班 ${s['加班'] || 0} · 年假 ${s['年假'] || 0} · 病假 ${s['病假'] || 0} · 事假 ${s['事假'] || 0} · 迟到 ${s['迟到'] || 0} · 早退 ${s['早退'] || 0} · 旷工 ${s['旷工'] || 0} · 异常 ${s['异常'] || 0}`;
  if (M.confirmDraftSig) {
    $('cfSigPreview').src = M.confirmDraftSig;
    $('cfSigPreview').classList.remove('hidden');
    $('cfSigHint').classList.add('hidden');
  } else {
    $('cfSigPreview').classList.add('hidden');
    $('cfSigHint').classList.remove('hidden');
  }
  $('cfSubmitBtn').classList.toggle('hidden', !!c.signed);
  $('confirmModal').classList.remove('hidden');
};
window.closeConfirmModal = () => $('confirmModal').classList.add('hidden');
// Downscale a signature dataURL to a max width so the stored image stays small.
function downscaleSig(dataUrl, maxW) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.width <= maxW) return resolve(dataUrl);
      const k = maxW / img.width;
      const cv = document.createElement('canvas');
      cv.width = maxW; cv.height = Math.max(1, Math.round(img.height * k));
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      resolve(cv.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
$('cfSubmitBtn').addEventListener('click', async () => {
  if (!M.activeConfirm) return;
  if (!M.confirmDraftSig) return toast('请先点击签名区完成手写签名');
  const sig = await downscaleSig(M.confirmDraftSig, 480);
  // Signature upload uses the (optional) direct channel — see DIRECT_API_URL.
  const res = await apiDirect('signAttendanceConfirmation', { confirmationId: M.activeConfirm._id, signatureDataUrl: sig });
  toast(res.message);
  if (res.code === 0) { closeConfirmModal(); loadMyConfirmations(); }
});

(async function boot() {
  if (M.token && M.user) {
    try {
      const res = await api('me');
      if (res.code === 0 && res.data.user) { M.user = res.data.user; await enterMain(); return; }
    } catch (_) {}
  }
  $('vLogin').classList.remove('hidden');
})();
