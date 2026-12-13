const API_URL = 'api';

const S = {
  token: localStorage.getItem('safe_admin_token') || '',
  user: null,
  loginType: 'password',
  captchaId: '',
  sites: [],
  users: [],
  org: { departments: [], teams: [], deptUserCounts: {}, teamUserCounts: {} },
  usersPage: { page: 1, pageSize: 20, total: 0, keyword: '', departmentId: '', teamId: '', role: '', status: '' },
  dashPage: { page: 1, pageSize: 20, total: 0 },
  attPage: { page: 1, pageSize: 50, total: 0 },
  signPage: { page: 1, pageSize: 50, total: 0 },
  courses: [],
  briefings: [],
  signs: [],
  attendance: [],
  // Map fence editor state
  map: null,
  fenceMode: 'circle', // circle | polygon
  circleLayer: null,
  centerMarker: null,
  polyLayer: null,
  polyMarkers: [],
  polyPoints: [],
};

const $ = (id) => document.getElementById(id);
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function todayStr() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); }
function fmtTime(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function toast(msg) {
  const el = $('toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}

async function api(action, params = {}) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, token: S.token, ...params }),
  });
  const data = await res.json();
  if (data.code === 401 && action !== 'login') { logout(true); throw new Error(data.message); }
  return data;
}

// ==================== Login ====================
document.querySelectorAll('.l-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.l-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    S.loginType = btn.dataset.ltype;
    $('pwdFields').classList.toggle('hidden', S.loginType !== 'password');
    $('smsFields').classList.toggle('hidden', S.loginType !== 'sms');
  });
});

async function loadCaptcha() {
  const res = await api('getCaptcha');
  if (res.code === 0) { S.captchaId = res.data.captchaId; $('captchaImg').src = res.data.svgDataUri; }
}
$('captchaImg').addEventListener('click', loadCaptcha);

$('sendLoginSmsBtn').addEventListener('click', async () => {
  const phone = $('lSmsPhone').value.trim();
  if (!phone) return toast('请先输入手机号');
  const res = await api('sendSmsCode', { phone });
  if (res.code === 0 && res.data && res.data.demoCode) $('lSmsCode').value = res.data.demoCode;
  toast(res.message || '已发送');
});

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginErr').classList.add('hidden');
  const payload = S.loginType === 'sms'
    ? { loginType: 'sms', phone: $('lSmsPhone').value.trim(), smsCode: $('lSmsCode').value.trim(), requireCaptcha: false, client: 'web' }
    : { loginType: 'password', account: $('lAccount').value.trim(), password: $('lPassword').value, captchaId: S.captchaId, captchaCode: $('lCaptcha').value.trim(), requireCaptcha: true, client: 'web' };

  const res = await api('login', payload);
  if (res.code !== 0) {
    $('loginErr').textContent = res.message || '登录失败';
    $('loginErr').classList.remove('hidden');
    if (S.loginType === 'password') { $('lCaptcha').value = ''; loadCaptcha(); }
    return;
  }
  if (res.data.user.role === 'worker') {
    $('loginErr').textContent = '普通员工请使用手机端 /mobile/ 登录';
    $('loginErr').classList.remove('hidden');
    return;
  }
  S.token = res.data.token;
  S.user = res.data.user;
  localStorage.setItem('safe_admin_token', S.token);
  enterApp();
});

function logout(silent) {
  S.token = ''; S.user = null; localStorage.removeItem('safe_admin_token');
  $('appView').classList.add('hidden'); $('loginView').classList.remove('hidden');
  loadCaptcha();
  if (!silent) toast('已退出');
}
$('logoutBtn').addEventListener('click', () => logout(false));

// ==================== Navigation ====================
async function enterApp() {
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  $('curName').textContent = S.user.name;
  $('curDept').textContent = `${S.user.department || ''} ${S.user.teamName || ''}`.trim() || S.user.phone;
  $('sideRole').textContent = S.user.role === 'admin' ? '超级管理员' : '部门/班组管理员';
  document.querySelectorAll('.admin-only').forEach((el) => el.classList.toggle('hidden', S.user.role !== 'admin'));

  const today = todayStr();
  $('dashDate').value = today;
  $('attStart').value = today.slice(0, 8) + '01';
  $('attEnd').value = today;
  $('signDateFilter').value = today;
  $('boardMonth').value = today.slice(0, 7);
  $('confirmMonth').value = today.slice(0, 7);

  await refreshSitesCache();
  await loadOrg();
  switchTab('dashboard');
}

function switchTab(tab) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tab}`));
  if (tab === 'dashboard') loadDashboard();
  if (tab === 'attendance') loadAttendance();
  if (tab === 'board') loadBoard();
  if (tab === 'confirm') { confirmInitFilters(); loadConfirmations(); }
  if (tab === 'courses') loadCourses();
  if (tab === 'briefings') { loadBriefings(); loadSigns(); }
  if (tab === 'sites') { initFenceMap(); loadSitesTable(); }
  if (tab === 'users') loadUsers();
  if (tab === 'org') loadOrg();
  if (tab === 'sms') loadSettings();
  if (tab === 'audit') loadAuditLogs();
}
document.querySelectorAll('.nav-item[data-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

async function refreshSitesCache() {
  const res = await api('listSites');
  S.sites = (res.data && res.data.sites) || [];
  const opts = '<option value="">全部项目点</option>' + S.sites.map((s) => `<option value="${s._id}">${esc(s.siteName)}</option>`).join('');
  ['dashSite', 'attSite', 'signSiteFilter'].forEach((id) => { const el = $(id); if (el) el.innerHTML = opts; });
}

// ==================== 0. Pager & org helpers ====================
function renderPager(containerId, page, pageSize, total, onPage) {
  const el = $(containerId);
  if (!el) return;
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const cur = Math.min(Math.max(1, page), totalPages);
  if (!total) { el.innerHTML = '<span class="pager-info">共 0 条</span>'; return; }
  const pages = [];
  const push = (n) => { if (!pages.includes(n)) pages.push(n); };
  push(1);
  for (let n = cur - 1; n <= cur + 1; n++) if (n > 1 && n < totalPages) push(n);
  push(totalPages);
  pages.sort((a, b) => a - b);
  let html = `<button class="pager-btn" ${cur <= 1 ? 'disabled' : ''} data-pg="${cur - 1}">上一页</button>`;
  let prev = 0;
  for (const n of pages) {
    if (n - prev > 1) html += '<span class="pager-ellipsis">…</span>';
    html += `<button class="pager-btn ${n === cur ? 'cur' : ''}" data-pg="${n}">${n}</button>`;
    prev = n;
  }
  html += `<button class="pager-btn" ${cur >= totalPages ? 'disabled' : ''} data-pg="${cur + 1}">下一页</button>`;
  html += `<span class="pager-info">第 ${cur}/${totalPages} 页 · 共 ${total} 条</span>`;
  el.innerHTML = html;
  el.querySelectorAll('.pager-btn[data-pg]').forEach((b) => {
    b.addEventListener('click', () => { const np = Number(b.dataset.pg); if (np >= 1 && np <= totalPages && np !== cur) onPage(np); });
  });
}

function fillDeptOptions(sel, selectedId, emptyLabel) {
  if (!sel) return;
  const label = emptyLabel === undefined ? '请选择部门 / 中心' : emptyLabel;
  sel.innerHTML = `<option value="">${esc(label)}</option>` + S.org.departments.map((d) => `<option value="${d._id}" ${d._id === selectedId ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
}
function fillTeamOptions(sel, departmentId, selectedId, emptyLabel) {
  if (!sel) return;
  const label = emptyLabel === undefined ? '请选择班组' : emptyLabel;
  const teams = S.org.teams.filter((t) => !departmentId || t.departmentId === departmentId);
  sel.innerHTML = `<option value="">${esc(label)}</option>` + teams.map((t) => `<option value="${t._id}" ${t._id === selectedId ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
}
function deptNameOf(deptId) { const d = S.org.departments.find((x) => x._id === deptId); return d ? d.name : ''; }
function teamNameOf(teamId) { const t = S.org.teams.find((x) => x._id === teamId); return t ? t.name : ''; }
// Resolve (departmentId, teamId) for a record that may only carry legacy name strings.
function resolveTargetIds(item) {
  let deptId = item.departmentId || '';
  let teamId = item.teamId || '';
  if (!deptId && item.department) { const d = S.org.departments.find((x) => x.name === item.department); deptId = d ? d._id : ''; }
  if (!teamId && item.teamName && deptId) { const t = S.org.teams.find((x) => x.departmentId === deptId && x.name === item.teamName); teamId = t ? t._id : ''; }
  return { departmentId: deptId, teamId };
}
// The signed-in manager's own org ids (with name fallback for legacy accounts).
function myOrgIds() {
  return resolveTargetIds({ departmentId: S.user.departmentId || '', teamId: S.user.teamId || '', department: S.user.department || '', teamName: S.user.teamName || '' });
}

async function loadOrg() {
  const res = await api('listOrg');
  if (res.code !== 0) return;
  S.org.departments = (res.data && res.data.departments) || [];
  S.org.teams = (res.data && res.data.teams) || [];
  S.org.deptUserCounts = (res.data && res.data.deptUserCounts) || {};
  S.org.teamUserCounts = (res.data && res.data.teamUserCounts) || {};
  renderOrg();
  fillDeptOptions($('uDeptFilter'), S.usersPage.departmentId, '全部部门');
  fillTeamOptions($('uTeamFilter'), S.usersPage.departmentId, S.usersPage.teamId, '全部班组');
  const orgDeptSel = $('orgTeamDeptSel');
  if (orgDeptSel) fillDeptOptions(orgDeptSel, orgDeptSel.value || '', '请选择部门 / 中心');
  boardInitFilters();
}
function renderOrg() {
  const deptTbody = $('orgDeptTbody');
  if (deptTbody) {
    deptTbody.innerHTML = S.org.departments.map((d, i) => {
      const teamCount = S.org.teams.filter((t) => t.departmentId === d._id).length;
      return `<tr><td>${i + 1}</td><td><strong>${esc(d.name)}</strong></td><td>${teamCount}</td><td>${S.org.deptUserCounts[d._id] || 0}</td>
      <td><button class="btn btn-secondary btn-sm" onclick="orgRenameDept('${d._id}')">重命名</button>
      <button class="btn btn-ghost btn-sm" onclick="orgDelDept('${d._id}')">删除</button></td></tr>`;
    }).join('') || '<tr><td colspan="5" class="empty-cell">暂无部门 / 中心</td></tr>';
  }
  const teamTbody = $('orgTeamTbody');
  if (teamTbody) {
    teamTbody.innerHTML = S.org.teams.map((t, i) => `<tr><td>${i + 1}</td><td><strong>${esc(t.name)}</strong></td><td>${esc(deptNameOf(t.departmentId))}</td><td>${S.org.teamUserCounts[t._id] || 0}</td>
      <td><button class="btn btn-secondary btn-sm" onclick="orgRenameTeam('${t._id}')">重命名</button>
      <button class="btn btn-ghost btn-sm" onclick="orgDelTeam('${t._id}')">删除</button></td></tr>`).join('')
      || '<tr><td colspan="5" class="empty-cell">暂无班组</td></tr>';
  }
}
window.orgRenameDept = async (id) => {
  const d = S.org.departments.find((x) => x._id === id);
  if (!d) return;
  const name = prompt('重命名部门 / 中心', d.name);
  if (name == null) return;
  const res = await api('saveDepartment', { departmentId: id, name: name.trim() });
  toast(res.message);
  if (res.code === 0) { await loadOrg(); loadUsers(); }
};
window.orgDelDept = async (id) => {
  const d = S.org.departments.find((x) => x._id === id);
  if (!d) return;
  if (!confirm(`确定删除部门 / 中心「${d.name}」？有班组或员工时不可删除。`)) return;
  const res = await api('deleteDepartment', { departmentId: id });
  toast(res.message);
  if (res.code === 0) loadOrg();
};
window.orgRenameTeam = async (id) => {
  const t = S.org.teams.find((x) => x._id === id);
  if (!t) return;
  const name = prompt('重命名班组', t.name);
  if (name == null) return;
  const res = await api('saveTeam', { teamId: id, name: name.trim(), departmentId: t.departmentId });
  toast(res.message);
  if (res.code === 0) { await loadOrg(); loadUsers(); }
};
window.orgDelTeam = async (id) => {
  const t = S.org.teams.find((x) => x._id === id);
  if (!t) return;
  if (!confirm(`确定删除班组「${t.name}」？有员工或定向内容时不可删除。`)) return;
  const res = await api('deleteTeam', { teamId: id });
  toast(res.message);
  if (res.code === 0) loadOrg();
};

// ==================== 1. Dashboard ====================
async function loadDashboard() {
  const res = await api('getDashboardStats', { date: $('dashDate').value, siteId: $('dashSite').value, page: S.dashPage.page, pageSize: S.dashPage.pageSize });
  if (res.code !== 0) return;
  const { kpi, checklist } = res.data;
  S.dashPage.total = (res.data && res.data.total) || 0;
  S.dashPage.page = (res.data && res.data.page) || 1;
  $('kTotal').textContent = kpi.totalWorkers;
  $('kPunched').textContent = `${kpi.punchedCount} / ${kpi.totalWorkers}`;
  $('kEdu').textContent = `${kpi.eduCount} / ${kpi.totalWorkers}`;
  $('kSigned').textContent = `${kpi.signedCount} / ${kpi.pendingOutside}待审`;

  $('dashChecklistTbody').innerHTML = checklist.length
    ? checklist.map((w) => `
      <tr>
        <td><strong>${esc(w.name)}</strong></td>
        <td>${esc(w.phone)}</td>
        <td>${esc(w.department)} / ${esc(w.teamName)}</td>
        <td>${esc(w.jobType || '-')}</td>
        <td><span class="badge ${w.punchedIn ? 'ok' : 'warn'}">${w.punchedIn ? '已打卡' : '未打卡'}</span></td>
        <td><span class="badge ${w.eduDone ? 'ok' : 'danger'}">${w.eduDone ? '已完成' : '未学习'}</span></td>
        <td><span class="badge ${w.briefingSigned ? 'ok' : 'danger'}">${w.briefingSigned ? '已签认' : '未签认'}</span></td>
      </tr>`).join('')
    : '<tr><td colspan="7" class="empty-cell">暂无人员数据</td></tr>';
  renderPager('dashPager', S.dashPage.page, S.dashPage.pageSize, S.dashPage.total, (np) => { S.dashPage.page = np; loadDashboard(); });
}
$('dashRefreshBtn').addEventListener('click', () => { S.dashPage.page = 1; loadDashboard(); });

// ==================== 2. Attendance ====================
async function loadAttendance() {
  const res = await api('queryAttendance', {
    startDate: $('attStart').value, endDate: $('attEnd').value,
    siteId: $('attSite').value, status: $('attStatus').value, keyword: $('attKw').value.trim(),
    page: S.attPage.page, pageSize: S.attPage.pageSize,
  });
  S.attendance = (res.data && res.data.records) || [];
  S.attPage.total = (res.data && res.data.total) || 0;
  S.attPage.page = (res.data && res.data.page) || 1;
  const stMap = { normal: ['ok', '正常'], late: ['warn', '迟到'], early: ['warn', '早退'], outside: ['danger', '围栏外外勤'] };
  $('attTbody').innerHTML = S.attendance.length
    ? S.attendance.map((a) => {
      const [cls, txt] = stMap[a.status] || ['draft', a.status];
      const photoHtml = a.photoDataUrl ? `<img src="${a.photoDataUrl}" class="sig-thumb" onclick="window.open('${a.photoDataUrl}')" /> ` : '';
      const appBtn = a.approvalStatus === 'pending'
        ? `<button class="btn btn-primary btn-sm" onclick="approveAtt('${a._id}', true)">通过</button> <button class="btn btn-ghost btn-sm" onclick="approveAtt('${a._id}', false)">驳回</button>`
        : `<span class="badge ${a.approvalStatus === 'rejected' ? 'danger' : 'ok'}">${a.approvalStatus === 'rejected' ? '已驳回' : '已通过'}</span>`;
      return `<tr>
        <td>${esc(a.workDate)}</td><td><strong>${esc(a.userName)}</strong></td><td>${esc(a.department)}/${esc(a.teamName)}</td>
        <td>${esc(a.siteName)}</td><td>${a.punchType === 'in' ? '上班' : '下班'}</td><td>${esc(a.punchHHMM)}${a.isEffective === false ? ' <span style="color:#94A3B8;font-size:12px;">(已更新)</span>' : ''}</td>
        <td>${a.distanceMeters >= 0 ? `${a.distanceMeters}m` : '-'}</td>
        <td><span class="badge ${cls}">${txt}</span></td>
        <td>${photoHtml}${esc(a.outsideReason || '-')}</td>
        <td>${appBtn}</td>
      </tr>`;
    }).join('')
    : '<tr><td colspan="10" class="empty-cell">暂无考勤记录</td></tr>';
  renderPager('attPager', S.attPage.page, S.attPage.pageSize, S.attPage.total, (np) => { S.attPage.page = np; loadAttendance(); });
}
$('attQueryBtn').addEventListener('click', () => { S.attPage.page = 1; loadAttendance(); });
window.approveAtt = async (id, approve) => {
  const res = await api('approveAttendance', { recordId: id, approve });
  toast(res.message); loadAttendance();
};
$('exportAttBtn').addEventListener('click', async () => {
  const res = await api('queryAttendance', {
    startDate: $('attStart').value, endDate: $('attEnd').value,
    siteId: $('attSite').value, status: $('attStatus').value, keyword: $('attKw').value.trim(),
    page: 1, pageSize: 0,
  });
  const all = (res.data && res.data.records) || [];
  if (!all.length) return toast('没有可导出的考勤记录');
  const rows = all.map((a) => ({
    日期: a.workDate, 姓名: a.userName, 手机号: a.phone, 部门: a.department, 班组: a.teamName,
    项目点: a.siteName, 类型: a.punchType === 'in' ? '上班' : '下班', 打卡时间: a.punchHHMM,
    是否有效: a.isEffective === false ? '否（已更新）' : '是',
    距围栏中心米: a.distanceMeters, 状态: a.status, 外勤原因: a.outsideReason || '', 审批状态: a.approvalStatus,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '考勤记录');
  XLSX.writeFile(wb, `考勤记录_${todayStr()}.xlsx`);
});

// ==================== 3. Safety Education ====================
// ---- Quiz builder: interactive entry (single / multiple / true-false), max 10 ----
// Draft shape: {type:'single'|'multiple'|'judge', question, options[], answerIndex, answerIndices[]}.
S.quizDraft = [];
function quizRenderBuilder() {
  const box = $('quizBuilder');
  if (!box) return;
  box.innerHTML = S.quizDraft.map((q, qi) => {
    const typeLabel = q.type === 'multiple' ? '多选' : (q.type === 'judge' ? '判断' : '单选');
    let optsHtml = '';
    if (q.type === 'judge') {
      optsHtml = ['对', '错'].map((opt, oi) => `
        <label style="display:inline-flex;gap:4px;align-items:center;margin:4px 12px 4px 0;"><input type="radio" name="qb_ans_${qi}" value="${oi}" ${Number(q.answerIndex) === oi ? 'checked' : ''} data-qi="${qi}" /><span>${opt}（${oi === 0 ? '正确' : '错误'}）</span></label>`).join('');
    } else {
      const inputType = q.type === 'multiple' ? 'checkbox' : 'radio';
      optsHtml = q.options.map((opt, oi) => `
        <div style="display:flex;gap:6px;align-items:center;margin:4px 0;">
          <label style="display:inline-flex;gap:4px;align-items:center;min-width:34px;"><input type="${inputType}" ${inputType === 'radio' ? `name="qb_ans_${qi}" value="${oi}"` : ''} ${q.type === 'multiple' ? ((q.answerIndices || []).includes(oi) ? 'checked' : '') : (Number(q.answerIndex) === oi ? 'checked' : '')} data-qi="${qi}" data-oi="${oi}" /><span>${String.fromCharCode(65 + oi)}</span></label>
          <input type="text" class="quiz-opt-input" data-qi="${qi}" data-oi="${oi}" value="${esc(opt)}" placeholder="选项 ${String.fromCharCode(65 + oi)}" style="flex:1;" />
          <button type="button" class="btn btn-ghost btn-sm quiz-delopt" data-qi="${qi}" data-oi="${oi}">×</button>
        </div>`).join('');
    }
    return `
    <div class="quiz-card" data-qi="${qi}">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong>第 ${qi + 1} 题 · ${typeLabel}</strong>
        <span>
          <select class="quiz-type-sel" data-qi="${qi}">
            <option value="single" ${q.type === 'single' ? 'selected' : ''}>单选</option>
            <option value="multiple" ${q.type === 'multiple' ? 'selected' : ''}>多选</option>
            <option value="judge" ${q.type === 'judge' ? 'selected' : ''}>判断</option>
          </select>
          <button type="button" class="btn btn-ghost btn-sm quiz-delq" data-qi="${qi}">删除</button>
        </span>
      </div>
      <input type="text" class="quiz-q-input" data-qi="${qi}" value="${esc(q.question)}" placeholder="题目内容" style="width:100%;margin-bottom:4px;" />
      <div class="quiz-opts">${optsHtml}</div>
      ${q.type !== 'judge' ? `<button type="button" class="btn btn-ghost btn-sm quiz-addopt" data-qi="${qi}">+ 添加选项</button>` : ''}
      <div style="font-size:12px;color:#64748B;margin-top:4px;">${q.type === 'multiple' ? '多选：勾选全部正确答案' : '单选/判断：点选一个正确答案'}</div>
    </div>`;
  }).join('') || '<div style="color:#64748B;font-size:13px;">暂无题目（留空即无测验）</div>';
  box.querySelectorAll('.quiz-q-input').forEach((inp) => inp.addEventListener('input', () => { S.quizDraft[Number(inp.dataset.qi)].question = inp.value; }));
  box.querySelectorAll('.quiz-opt-input').forEach((inp) => inp.addEventListener('input', () => { S.quizDraft[Number(inp.dataset.qi)].options[Number(inp.dataset.oi)] = inp.value; }));
  box.querySelectorAll('.quiz-type-sel').forEach((sel) => sel.addEventListener('change', () => {
    const qi = Number(sel.dataset.qi);
    const q = S.quizDraft[qi];
    q.type = sel.value;
    if (q.type === 'judge') { q.options = ['对', '错']; q.answerIndex = 0; q.answerIndices = []; }
    else if (q.type === 'multiple') {
      if (!Array.isArray(q.options) || q.options.length < 2) q.options = ['', '', '', ''];
      q.answerIndices = (q.answerIndex !== undefined && q.answerIndex !== null) ? [Number(q.answerIndex)] : [];
      q.answerIndex = undefined;
    } else {
      if (!Array.isArray(q.options) || q.options.length < 2) q.options = ['', '', '', ''];
      q.answerIndex = 0; q.answerIndices = [];
    }
    quizRenderBuilder();
  }));
  box.querySelectorAll('input[type="radio"][name^="qb_ans_"]').forEach((r) => r.addEventListener('change', () => {
    S.quizDraft[Number(r.dataset.qi)].answerIndex = Number(r.value);
  }));
  box.querySelectorAll('input[type="checkbox"]').forEach((cb) => cb.addEventListener('change', () => {
    const q = S.quizDraft[Number(cb.dataset.qi)];
    const oi = Number(cb.dataset.oi);
    q.answerIndices = q.answerIndices || [];
    if (cb.checked && !q.answerIndices.includes(oi)) q.answerIndices.push(oi);
    if (!cb.checked) q.answerIndices = q.answerIndices.filter((x) => x !== oi);
  }));
  box.querySelectorAll('.quiz-addopt').forEach((b) => b.addEventListener('click', () => {
    const q = S.quizDraft[Number(b.dataset.qi)];
    if (q.options.length >= 8) return toast('每题最多 8 个选项');
    q.options.push('');
    quizRenderBuilder();
  }));
  box.querySelectorAll('.quiz-delopt').forEach((b) => b.addEventListener('click', () => {
    const q = S.quizDraft[Number(b.dataset.qi)];
    if (q.options.length <= 2) return toast('每题至少保留 2 个选项');
    const oi = Number(b.dataset.oi);
    q.options.splice(oi, 1);
    if (q.answerIndex !== undefined && q.answerIndex !== null) {
      if (q.answerIndex === oi) q.answerIndex = 0;
      else if (q.answerIndex > oi) q.answerIndex -= 1;
    }
    q.answerIndices = (q.answerIndices || []).filter((x) => x !== oi).map((x) => (x > oi ? x - 1 : x));
    quizRenderBuilder();
  }));
  box.querySelectorAll('.quiz-delq').forEach((b) => b.addEventListener('click', () => {
    S.quizDraft.splice(Number(b.dataset.qi), 1);
    quizRenderBuilder();
  }));
}
$('quizAddBtn').addEventListener('click', () => {
  if (S.quizDraft.length >= 10) return toast('随堂小测每次最多 10 道题');
  S.quizDraft.push({ type: 'single', question: '', options: ['', '', '', ''], answerIndex: 0, answerIndices: [] });
  quizRenderBuilder();
});
// Validate the draft and return the quiz array (null on error). Empty options are rejected
// (not silently dropped) so the answer indices never shift.
function quizCollect() {
  if (!S.quizDraft.length) return [];
  if (S.quizDraft.length > 10) { toast('随堂小测每次最多 10 道题'); return null; }
  const out = [];
  for (let i = 0; i < S.quizDraft.length; i++) {
    const q = S.quizDraft[i];
    const question = String(q.question || '').trim();
    if (!question) { toast(`第 ${i + 1} 题题目内容不能为空`); return null; }
    let options = (q.options || []).map((o) => String(o || '').trim());
    if (q.type === 'judge') options = ['对', '错'];
    if (options.length < 2) { toast(`第 ${i + 1} 题至少需要 2 个选项`); return null; }
    if (options.some((o) => !o)) { toast(`第 ${i + 1} 题请填写全部选项内容（或删除空白选项）`); return null; }
    if (q.type === 'multiple') {
      const ans = [...new Set((q.answerIndices || []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < options.length))];
      if (!ans.length) { toast(`第 ${i + 1} 题（多选）请至少勾选一个正确答案`); return null; }
      out.push({ type: 'multiple', question, options, answerIndices: ans });
    } else {
      const ai = Number(q.answerIndex);
      if (!Number.isInteger(ai) || ai < 0 || ai >= options.length) { toast(`第 ${i + 1} 题请选择正确答案`); return null; }
      out.push({ type: q.type === 'judge' ? 'judge' : 'single', question, options, answerIndex: ai });
    }
  }
  return out;
}
function quizLoadFromStored(list) {
  S.quizDraft = (Array.isArray(list) ? list : []).slice(0, 10).map((raw) => {
    const q = raw || {};
    const type = q.type === 'multiple' ? 'multiple' : (q.type === 'judge' ? 'judge' : 'single');
    let options = Array.isArray(q.options) ? q.options.map((o) => String(o == null ? '' : o)) : [];
    if (type === 'judge') options = ['对', '错'];
    if (options.length < 2) options = ['', ''];
    let answerIndex = (q.answerIndex !== undefined && q.answerIndex !== null) ? Number(q.answerIndex) : 0;
    let answerIndices = Array.isArray(q.answerIndices) ? q.answerIndices.map(Number) : [];
    if (type === 'multiple' && !answerIndices.length && q.answerIndex !== undefined) answerIndices = [Number(q.answerIndex)];
    return { type, question: String(q.question || ''), options, answerIndex, answerIndices };
  });
  quizRenderBuilder();
}

async function loadCourses() {
  const res = await api('listCourses');
  S.courses = (res.data && res.data.courses) || [];
  $('coursesTbody').innerHTML = S.courses.map((c) => {
    const scope = [c.department, c.teamName, (c.jobTypes || []).join('/')].filter(Boolean).join(' · ') || '全员通用';
    const quizCount = (c.quizQuestions || []).length;
    const quizTypes = (c.quizQuestions || []).map((q) => (q.type === 'multiple' ? '多' : (q.type === 'judge' ? '判' : '单'))).join('');
    return `<tr>
      <td><strong>${esc(c.title)}</strong></td>
      <td>${esc(c.effectiveFrom || c.targetDate || 'ALL')}</td>
      <td>${c.minReadSeconds || 0} 秒</td>
      <td>${quizCount ? `${quizCount} 题（${quizTypes}）` : '无'}</td>
      <td>${esc(scope)}</td>
      <td>${esc(c.creatorName || '-')}</td>
      <td>
        <button class="btn btn-secondary btn-sm" onclick="openEditCourse('${c._id}')">编辑</button>
        <button class="btn btn-ghost btn-sm" onclick="delCourse('${c._id}')">删除</button>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="7" class="empty-cell">暂无课件</td></tr>';
}

$('openAddCourseBtn').addEventListener('click', () => {
  $('courseModalTitle').textContent = '新增安全教育课件';
  $('cId').value = ''; $('cTitle').value = ''; $('cDate').value = todayStr(); $('cMinSec').value = 15;
  $('cJobs').value = ''; $('cVideo').value = ''; $('cBody').value = '';
  S.quizDraft = []; quizRenderBuilder();
  fillTargetModalOrg($('cDeptSel'), $('cTeamSel'), '', '');
  $('courseModal').classList.remove('hidden');
});
window.openEditCourse = (id) => {
  const c = S.courses.find((x) => x._id === id);
  if (!c) return;
  $('courseModalTitle').textContent = '编辑安全教育课件';
  $('cId').value = c._id; $('cTitle').value = c.title; $('cDate').value = c.effectiveFrom || c.targetDate || '';
  $('cMinSec').value = c.minReadSeconds || 0; $('cJobs').value = (c.jobTypes || []).join(',');
  $('cVideo').value = c.videoUrl || ''; $('cBody').value = c.contentBody || '';
  quizLoadFromStored(c.quizQuestions);
  const ct = resolveTargetIds(c);
  fillTargetModalOrg($('cDeptSel'), $('cTeamSel'), ct.departmentId, ct.teamId);
  $('courseModal').classList.remove('hidden');
};
$('courseForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const quizQuestions = quizCollect();
  if (quizQuestions === null) return;
  const res = await api('saveCourse', {
    courseId: $('cId').value, title: $('cTitle').value.trim(), effectiveFrom: $('cDate').value.trim(),
    minReadSeconds: Number($('cMinSec').value) || 0,
    jobTypes: $('cJobs').value.split(/[,，]/).map((x) => x.trim()).filter(Boolean),
    videoUrl: $('cVideo').value.trim(), contentBody: $('cBody').value.trim(), quizQuestions,
    teamId: $('cTeamSel').value, departmentId: $('cDeptSel').value,
    department: deptNameOf($('cDeptSel').value), teamName: teamNameOf($('cTeamSel').value),
  });
  if (res.code === 0) { $('courseModal').classList.add('hidden'); toast(res.message); loadCourses(); } else toast(res.message);
});
window.delCourse = async (id) => {
  if (!confirm('确定删除该课件？')) return;
  const res = await api('deleteCourse', { courseId: id });
  toast(res.message); loadCourses();
};

// ==================== 4. Briefings & Dual PDF Export ====================
async function loadBriefings() {
  const res = await api('listBriefings');
  S.briefings = (res.data && res.data.briefings) || [];
  $('briefingsTbody').innerHTML = S.briefings.map((b) => `
    <tr>
      <td><strong>${esc(b.title)}</strong></td><td>${esc(b.targetDate || 'ALL')}</td>
      <td>${esc([b.department, b.teamName].filter(Boolean).join(' · ') || '全员')}</td>
      <td>${esc(b.creatorName || '-')}</td>
      <td>
        <button class="btn btn-secondary btn-sm" onclick="openEditBriefing('${b._id}')">编辑</button>
        <button class="btn btn-ghost btn-sm" onclick="delBriefing('${b._id}')">删除</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="5" class="empty-cell">暂无交底书</td></tr>';
}

$('openAddBriefingBtn').addEventListener('click', () => {
  $('briefingModalTitle').textContent = '发布安全交底书';
  $('bId').value = ''; $('bTitle').value = `${todayStr()} 班前安全技术交底书`;
  $('bDate').value = todayStr(); $('bBody').value = '';
  fillTargetModalOrg($('bDeptSel'), $('bTeamSel'), '', '');
  $('briefingModal').classList.remove('hidden');
});
window.openEditBriefing = (id) => {
  const b = S.briefings.find((x) => x._id === id);
  if (!b) return;
  $('briefingModalTitle').textContent = '编辑安全交底书';
  $('bId').value = b._id; $('bTitle').value = b.title;
  $('bDate').value = b.targetDate || ''; $('bBody').value = b.contentBody || '';
  const bt = resolveTargetIds(b);
  fillTargetModalOrg($('bDeptSel'), $('bTeamSel'), bt.departmentId, bt.teamId);
  $('briefingModal').classList.remove('hidden');
};
$('briefingForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await api('saveBriefing', {
    briefingId: $('bId').value, title: $('bTitle').value.trim(),
    targetDate: $('bDate').value.trim() || 'ALL',
    contentBody: $('bBody').value.trim(),
    teamId: $('bTeamSel').value, departmentId: $('bDeptSel').value,
    department: deptNameOf($('bDeptSel').value), teamName: teamNameOf($('bTeamSel').value),
  });
  if (res.code === 0) { $('briefingModal').classList.add('hidden'); toast(res.message); loadBriefings(); } else toast(res.message);
});
window.delBriefing = async (id) => {
  if (!confirm('确定删除该交底书？')) return;
  await api('deleteBriefing', { briefingId: id });
  toast('已删除'); loadBriefings();
};

async function loadSigns() {
  const res = await api('queryBriefingSigns', { date: $('signDateFilter').value, siteId: $('signSiteFilter').value, page: S.signPage.page, pageSize: S.signPage.pageSize });
  S.signs = (res.data && res.data.signs) || [];
  S.signPage.total = (res.data && res.data.total) || 0;
  S.signPage.page = (res.data && res.data.page) || 1;
  $('signsTbody').innerHTML = S.signs.map((s) => `
    <tr>
      <td><input type="checkbox" class="sign-chk" value="${s._id}" /></td>
      <td>${esc(s.signDate)}</td><td><strong>${esc(s.userName)}</strong></td><td>${esc(s.jobType || '-')} / ${esc(s.teamName || '-')}</td>
      <td>${esc(s.siteName)}</td><td>${esc(s.briefingTitle)}</td><td>${s.distanceMeters}m</td>
      <td><img src="${s.signatureDataUrl}" class="sig-thumb" onclick="previewSinglePdf('${s._id}')" /></td>
      <td>${fmtTime(s.signedAt)}</td><td>${esc(s.voucherNo)}</td>
      <td><button class="btn btn-secondary btn-sm" onclick="previewSinglePdf('${s._id}')">确认单</button></td>
    </tr>`).join('') || '<tr><td colspan="11" class="empty-cell">暂无签认记录</td></tr>';

  $('selAllSigns').checked = false;
  $('selAllSigns').onchange = (e) => { document.querySelectorAll('.sign-chk').forEach((c) => (c.checked = e.target.checked)); updateSignSel(); };
  document.querySelectorAll('.sign-chk').forEach((c) => (c.onchange = updateSignSel));
  updateSignSel();
  renderPager('signsPager', S.signPage.page, S.signPage.pageSize, S.signPage.total, (np) => { S.signPage.page = np; loadSigns(); });
}
$('signQueryBtn').addEventListener('click', () => { S.signPage.page = 1; loadSigns(); });
function updateSignSel() { $('signSelCount').textContent = `已选 ${document.querySelectorAll('.sign-chk:checked').length} 条`; }
function getPickedSigns() {
  const ids = new Set(Array.from(document.querySelectorAll('.sign-chk:checked')).map((c) => c.value));
  return ids.size > 0 ? S.signs.filter((s) => ids.has(s._id)) : S.signs;
}
// Export needs the FULL filtered set, not just the current page: fetch all when nothing is picked.
async function getSignsForExport() {
  const picked = getPickedSigns();
  if (document.querySelectorAll('.sign-chk:checked').length > 0) return picked;
  const res = await api('queryBriefingSigns', { date: $('signDateFilter').value, siteId: $('signSiteFilter').value, page: 1, pageSize: 0 });
  return (res.data && res.data.signs) || [];
}

function buildSingleSheet(s) {
  return `
    <div class="pdf-sheet">
      <div class="pdf-title">${esc(s.briefingTitle)}（个人安全交底签认单）</div>
      <div class="pdf-meta">
        <div>签认人：<strong>${esc(s.userName)}</strong>（${esc(s.phone)}）</div>
        <div>部门 / 班组：${esc(s.department || '-')} / ${esc(s.teamName || '-')}</div>
        <div>工种：${esc(s.jobType || '-')}</div>
        <div>项目点：${esc(s.siteName)}（距中心 ${s.distanceMeters}m）</div>
        <div>GPS 坐标：${Number(s.lat).toFixed(6)}, ${Number(s.lng).toFixed(6)}</div>
        <div>签认时间：${fmtTime(s.signedAt)}</div>
      </div>
      <div class="pdf-body">${esc(s.docSnapshot)}</div>
      <div class="pdf-sig-row">
        <div><div>电子凭证号：<strong>${esc(s.voucherNo)}</strong></div><div style="font-size:12px;color:#64748B;">本人已阅读并承诺严格遵守上述安全技术交底要求</div></div>
        <img src="${s.signatureDataUrl}" class="pdf-sig-img" />
      </div>
    </div>`;
}

window.previewSinglePdf = (id) => {
  const s = S.signs.find((x) => x._id === id);
  if (!s) return;
  $('pdfModalTitle').textContent = `单人安全交底签认单（${s.userName}）`;
  $('pdfContent').innerHTML = buildSingleSheet(s);
  $('pdfModal').classList.remove('confirm-pdf-mode');
  $('pdfModal').classList.remove('hidden');
};

$('exportSinglePdfBtn').addEventListener('click', async () => {
  const list = await getSignsForExport();
  if (!list.length) return toast('没有可导出的签认记录');
  $('pdfModalTitle').textContent = `批量单人安全交底确认单（共 ${list.length} 份 · 一人一页打印/PDF）`;
  $('pdfContent').innerHTML = list.map(buildSingleSheet).join('');
  $('pdfModal').classList.remove('confirm-pdf-mode');
  $('pdfModal').classList.remove('hidden');
});

$('exportTeamPdfBtn').addEventListener('click', async () => {
  const list = await getSignsForExport();
  if (!list.length) return toast('没有可导出的签认记录');
  const first = list[0];
  $('pdfModalTitle').textContent = `班组多人安全交底汇总签字表（共 ${list.length} 人）`;
  $('pdfModal').classList.remove('confirm-pdf-mode');
  $('pdfContent').innerHTML = `
    <div class="pdf-sheet">
      <div class="pdf-title">${esc(first.briefingTitle)}（班组汇总签字表）</div>
      <div class="pdf-meta">
        <div>项目点：<strong>${esc(first.siteName)}</strong></div>
        <div>交底日期：<strong>${esc(first.signDate)}</strong></div>
        <div>已签认人数：<strong>${list.length} 人</strong></div>
      </div>
      <div class="pdf-body">${esc(first.docSnapshot)}</div>
      <div style="font-weight:700;margin-bottom:8px;">作业人员手写签认汇总：</div>
      <div class="team-sig-grid">
        ${list.map((s) => `
          <div class="team-sig-cell">
            <div class="team-sig-name">${esc(s.userName)} · ${esc(s.jobType || '作业员')}</div>
            <img src="${s.signatureDataUrl}" />
            <div class="team-sig-sub">${fmtTime(s.signedAt)} · ${s.distanceMeters}m</div>
          </div>`).join('')}
      </div>
    </div>`;
  $('pdfModal').classList.remove('hidden');
});

// ==================== 5. Sites & Interactive Map Fence ====================
function initFenceMap() {
  if (S.map || typeof L === 'undefined') {
    if (S.map) setTimeout(() => S.map.invalidateSize(), 100);
    return;
  }
  S.map = L.map('fenceMap').setView([39.9042, 116.4074], 12);
  L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
    subdomains: '1234', maxZoom: 18, attribution: '高德地图 (GCJ-02)',
  }).addTo(S.map);

  S.map.on('click', (e) => {
    const { lat, lng } = e.latlng;
    if (S.fenceMode === 'circle') {
      $('stLat').value = lat.toFixed(6);
      $('stLng').value = lng.toFixed(6);
      redrawFenceOverlay();
    } else {
      S.polyPoints.push([Number(lat.toFixed(6)), Number(lng.toFixed(6))]);
      // Update center to centroid
      const avgLat = S.polyPoints.reduce((a, p) => a + p[0], 0) / S.polyPoints.length;
      const avgLng = S.polyPoints.reduce((a, p) => a + p[1], 0) / S.polyPoints.length;
      $('stLat').value = avgLat.toFixed(6);
      $('stLng').value = avgLng.toFixed(6);
      redrawFenceOverlay();
    }
  });
  resetSiteForm();
}

function setFenceMode(mode) {
  S.fenceMode = mode;
  $('fenceModeCircleBtn').className = mode === 'circle' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
  $('fenceModePolyBtn').className = mode === 'polygon' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
  $('radiusField').classList.toggle('hidden', mode !== 'circle');
  $('polyInfoField').classList.toggle('hidden', mode !== 'polygon');
  $('clearPolyBtn').classList.toggle('hidden', mode !== 'polygon');
  $('mapTip').textContent = mode === 'circle'
    ? '圆形模式：点击地图设置围栏中心点，拖动下方滑块调节允许半径（米）。'
    : '多边形模式：依次点击地图添加围栏边界顶点（至少 3 个点自动闭合圈定施工区）。';
  redrawFenceOverlay();
}

$('fenceModeCircleBtn').addEventListener('click', () => setFenceMode('circle'));
$('fenceModePolyBtn').addEventListener('click', () => setFenceMode('polygon'));
$('clearPolyBtn').addEventListener('click', () => { S.polyPoints = []; redrawFenceOverlay(); });
$('stRadius').addEventListener('input', () => { $('radiusValTxt').textContent = $('stRadius').value; redrawFenceOverlay(); });

function redrawFenceOverlay() {
  if (!S.map) return;
  if (S.circleLayer) { S.map.removeLayer(S.circleLayer); S.circleLayer = null; }
  if (S.centerMarker) { S.map.removeLayer(S.centerMarker); S.centerMarker = null; }
  if (S.polyLayer) { S.map.removeLayer(S.polyLayer); S.polyLayer = null; }
  S.polyMarkers.forEach((m) => S.map.removeLayer(m));
  S.polyMarkers = [];

  const lat = Number($('stLat').value) || 39.9042;
  const lng = Number($('stLng').value) || 116.4074;

  if (S.fenceMode === 'circle') {
    const r = Number($('stRadius').value) || 300;
    S.centerMarker = L.marker([lat, lng]).addTo(S.map);
    S.circleLayer = L.circle([lat, lng], { radius: r, color: '#0F766E', fillColor: '#14B8A6', fillOpacity: 0.22 }).addTo(S.map);
  } else {
    $('polyCountTxt').textContent = S.polyPoints.length;
    S.polyPoints.forEach((pt) => {
      S.polyMarkers.push(L.circleMarker(pt, { radius: 5, color: '#0F766E', fillColor: '#fff', fillOpacity: 1 }).addTo(S.map));
    });
    if (S.polyPoints.length >= 3) {
      S.polyLayer = L.polygon(S.polyPoints, { color: '#0F766E', fillColor: '#14B8A6', fillOpacity: 0.25 }).addTo(S.map);
    }
  }
}

function resetSiteForm() {
  $('siteFormTitle').textContent = '新建项目点与电子围栏';
  $('editSiteId').value = ''; $('stName').value = ''; $('stAddress').value = '';
  $('stLat').value = '39.9042'; $('stLng').value = '116.4074'; // example default (Beijing)
  $('stRadius').value = 300; $('radiusValTxt').textContent = '300';
  $('stStart').value = '08:30'; $('stEnd').value = '17:30';
  $('stAllowOutside').checked = false; $('stRequirePhoto').checked = false;
  S.polyPoints = [];
  setFenceMode('circle');
  if (S.map) S.map.setView([39.9042, 116.4074], 12);
}
$('newSiteBtn').addEventListener('click', resetSiteForm);

async function loadSitesTable() {
  await refreshSitesCache();
  $('sitesTbody').innerHTML = S.sites.map((s) => `
    <tr>
      <td><strong>${esc(s.siteName)}</strong></td>
      <td>${s.fenceType === 'polygon' ? `多边形 (${(s.polygon || []).length}点)` : `圆形 (${s.radiusMeters}m)`}</td>
      <td>${Number(s.lat).toFixed(5)}, ${Number(s.lng).toFixed(5)}</td>
      <td>${esc(s.workStartTime)} ~ ${esc(s.workEndTime)}</td>
      <td><span class="badge ${s.allowOutsideField ? 'warn' : 'draft'}">${s.allowOutsideField ? '允许外勤申请' : '严禁范围外'}</span></td>
      <td><span class="badge ${s.requirePhoto ? 'ok' : 'draft'}">${s.requirePhoto ? '强制拍照' : '不强制'}</span></td>
      <td>
        <button class="btn btn-secondary btn-sm" onclick="editSite('${s._id}')">编辑围栏</button>
        ${S.user.role === 'admin' ? `<button class="btn btn-ghost btn-sm" onclick="delSite('${s._id}')">删除</button>` : ''}
      </td>
    </tr>`).join('');
}

window.editSite = (id) => {
  const s = S.sites.find((x) => x._id === id);
  if (!s) return;
  $('siteFormTitle').textContent = `编辑项目点：${s.siteName}`;
  $('editSiteId').value = s._id; $('stName').value = s.siteName; $('stAddress').value = s.address || '';
  $('stLat').value = s.lat; $('stLng').value = s.lng;
  $('stRadius').value = s.radiusMeters || 300; $('radiusValTxt').textContent = s.radiusMeters || 300;
  $('stStart').value = s.workStartTime || '08:30'; $('stEnd').value = s.workEndTime || '17:30';
  $('stAllowOutside').checked = Boolean(s.allowOutsideField);
  $('stRequirePhoto').checked = Boolean(s.requirePhoto);
  S.polyPoints = Array.isArray(s.polygon) ? s.polygon.slice() : [];
  setFenceMode(s.fenceType === 'polygon' ? 'polygon' : 'circle');
  if (S.map) S.map.setView([Number(s.lat), Number(s.lng)], 15);
};

$('siteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (S.fenceMode === 'polygon' && S.polyPoints.length < 3) return toast('多边形围栏至少需要在地图上点击 3 个顶点');
  const res = await api('saveSite', {
    siteId: $('editSiteId').value, siteName: $('stName').value.trim(), address: $('stAddress').value.trim(),
    fenceType: S.fenceMode, lat: Number($('stLat').value), lng: Number($('stLng').value),
    radiusMeters: Number($('stRadius').value) || 300, polygon: S.polyPoints,
    workStartTime: $('stStart').value, workEndTime: $('stEnd').value,
    allowOutsideField: $('stAllowOutside').checked, requirePhoto: $('stRequirePhoto').checked,
  });
  toast(res.message);
  if (res.code === 0) loadSitesTable();
});
window.delSite = async (id) => {
  if (!confirm('确定删除该项目点？')) return;
  await api('deleteSite', { siteId: id });
  toast('已删除'); loadSitesTable();
};

// ==================== 6. Users ====================
async function loadUsers() {
  const p = S.usersPage;
  const res = await api('listUsers', {
    page: p.page, pageSize: p.pageSize,
    keyword: p.keyword, departmentId: p.departmentId, teamId: p.teamId, role: p.role, status: p.status,
  });
  if (res.code !== 0) return;
  S.users = (res.data && res.data.users) || [];
  p.total = (res.data && res.data.total) || 0;
  p.page = (res.data && res.data.page) || 1;
  const rMap = { admin: '超级管理员', manager: '部门/班组管理员', worker: '普通员工' };
  $('usersTbody').innerHTML = S.users.length ? S.users.map((u, i) => `
    <tr>
      <td>${(p.page - 1) * p.pageSize + i + 1}</td>
      <td><strong>${esc(u.name)}</strong></td><td>${esc(u.username)}</td><td>${esc(u.phone)}</td>
      <td><span class="badge ${u.role === 'worker' ? 'draft' : 'ok'}">${rMap[u.role] || u.role}</span></td>
      <td>${esc(u.department)} / ${esc(u.teamName)}</td><td>${esc(u.jobType || '-')}</td>
      <td><span class="badge ${u.status === 'active' ? 'ok' : 'danger'}">${u.status === 'active' ? '启用' : '禁用'}</span></td>
      <td>
        <button class="btn btn-secondary btn-sm" onclick="openEditUser('${u._id}')">编辑</button>
        ${S.user.role === 'admin' && u._id !== S.user._id ? `<button class="btn btn-ghost btn-sm" onclick="delUser('${u._id}')">删除</button>` : ''}
      </td>
    </tr>`).join('') : '<tr><td colspan="9" class="empty-cell">暂无员工账号</td></tr>';
  const totalEl = $('uTotalTxt');
  if (totalEl) totalEl.textContent = `共 ${p.total} 人`;
  renderPager('usersPager', p.page, p.pageSize, p.total, (np) => { p.page = np; loadUsers(); });
}

// ---- Users filter bar ----
function readUserFilters(resetPage) {
  const p = S.usersPage;
  p.keyword = $('uKw').value.trim();
  p.departmentId = $('uDeptFilter').value;
  p.teamId = $('uTeamFilter').value;
  p.role = $('uRoleFilter').value;
  p.status = $('uStatusFilter').value;
  p.pageSize = Number($('uPageSize').value) || 20;
  if (resetPage) p.page = 1;
}
$('uQueryBtn').addEventListener('click', () => { readUserFilters(true); loadUsers(); });
$('uKw').addEventListener('keydown', (e) => { if (e.key === 'Enter') { readUserFilters(true); loadUsers(); } });
$('uDeptFilter').addEventListener('change', () => {
  fillTeamOptions($('uTeamFilter'), $('uDeptFilter').value, '', '全部班组');
  readUserFilters(true);
  loadUsers();
});
['uTeamFilter', 'uRoleFilter', 'uStatusFilter', 'uPageSize'].forEach((id) => {
  $(id).addEventListener('change', () => { readUserFilters(true); loadUsers(); });
});

function renderUserSiteChks(selected = []) {
  const set = new Set(selected);
  $('uSiteChks').innerHTML = S.sites.map((s) => `<label class="tag-item"><input type="checkbox" class="u-site-chk" value="${s._id}" ${set.has(s._id) ? 'checked' : ''} /><span>${esc(s.siteName)}</span></label>`).join('');
}

function fillUserModalOrg(departmentId, teamId) {
  const deptSel = $('uDeptSel'), teamSel = $('uTeamSel');
  if (S.user.role === 'manager') {
    const my = myOrgIds();
    deptSel.innerHTML = `<option value="${my.departmentId}">${esc(S.user.department || '')}</option>`;
    teamSel.innerHTML = `<option value="${my.teamId}">${esc(S.user.teamName || '')}</option>`;
    deptSel.disabled = true; teamSel.disabled = true;
  } else {
    deptSel.disabled = false; teamSel.disabled = false;
    fillDeptOptions(deptSel, departmentId || '', '请选择部门 / 中心');
    fillTeamOptions(teamSel, departmentId || '', teamId || '', '请选择班组');
  }
}
// Course/briefing targeting selects: blank dept = all staff, blank team = whole dept.
function fillTargetModalOrg(deptSel, teamSel, departmentId, teamId) {
  if (S.user.role === 'manager') {
    const my = myOrgIds();
    deptSel.innerHTML = `<option value="${my.departmentId}">${esc(S.user.department || '')}</option>`;
    teamSel.innerHTML = `<option value="${my.teamId}">${esc(S.user.teamName || '')}</option>`;
    deptSel.disabled = true; teamSel.disabled = true;
  } else {
    deptSel.disabled = false; teamSel.disabled = false;
    fillDeptOptions(deptSel, departmentId || '', '全员（不定向）');
    fillTeamOptions(teamSel, departmentId || '', teamId || '', '该部门全部');
  }
}

$('openAddUserBtn').addEventListener('click', () => {
  $('userModalTitle').textContent = '新增员工账号';
  $('uId').value = ''; $('uName').value = ''; $('uUsername').value = ''; $('uUsername').disabled = false;
  $('uPhone').value = ''; $('uPwd').value = 'Demo@2026'; $('uRole').value = 'worker';
  $('uJob').value = '';
  S.editingUserStatus = 'active';
  fillUserModalOrg('', '');
  renderUserSiteChks(S.sites.map((s) => s._id));
  $('userModal').classList.remove('hidden');
});

window.openEditUser = (id) => {
  const u = S.users.find((x) => x._id === id);
  if (!u) return;
  $('userModalTitle').textContent = `编辑账号：${u.name}`;
  $('uId').value = u._id; $('uName').value = u.name; $('uUsername').value = u.username; $('uUsername').disabled = true;
  $('uPhone').value = u.phone; $('uPwd').value = ''; $('uRole').value = u.role;
  $('uJob').value = u.jobType || '';
  S.editingUserStatus = u.status || 'active';
  const t = resolveTargetIds(u);
  fillUserModalOrg(t.departmentId, t.teamId);
  renderUserSiteChks(u.siteIds || []);
  $('userModal').classList.remove('hidden');
};

$('userForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const siteIds = Array.from(document.querySelectorAll('.u-site-chk:checked')).map((c) => c.value);
  const res = await api('saveUser', {
    userId: $('uId').value, name: $('uName').value.trim(), username: $('uUsername').value.trim(),
    phone: $('uPhone').value.trim(), password: $('uPwd').value, role: $('uRole').value,
    teamId: $('uTeamSel').value, department: deptNameOf($('uDeptSel').value), teamName: teamNameOf($('uTeamSel').value),
    jobType: $('uJob').value.trim(), siteIds, status: S.editingUserStatus || 'active',
  });
  if (res.code === 0) { $('userModal').classList.add('hidden'); toast(res.message); loadUsers(); } else toast(res.message);
});
window.delUser = async (id) => {
  if (!confirm('确定删除该账号？')) return;
  await api('deleteUser', { userId: id });
  toast('已删除'); loadUsers();
};

// ==================== 6b. Org add + users import/export ====================
$('orgAddDeptBtn').addEventListener('click', async () => {
  const name = $('orgDeptName').value.trim();
  if (!name) return toast('请输入部门 / 中心名称');
  const res = await api('saveDepartment', { name });
  toast(res.message);
  if (res.code === 0) { $('orgDeptName').value = ''; loadOrg(); }
});
$('orgAddTeamBtn').addEventListener('click', async () => {
  const name = $('orgTeamName').value.trim();
  const departmentId = $('orgTeamDeptSel').value;
  if (!departmentId) return toast('请先选择所属部门 / 中心');
  if (!name) return toast('请输入班组名称');
  const res = await api('saveTeam', { name, departmentId });
  toast(res.message);
  if (res.code === 0) { $('orgTeamName').value = ''; loadOrg(); }
});

$('uDeptSel').addEventListener('change', () => fillTeamOptions($('uTeamSel'), $('uDeptSel').value, '', '请选择班组'));
$('cDeptSel').addEventListener('change', () => fillTeamOptions($('cTeamSel'), $('cDeptSel').value, '', '该部门全部'));
$('bDeptSel').addEventListener('change', () => fillTeamOptions($('bTeamSel'), $('bDeptSel').value, '', '该部门全部'));

// ---- Employee import / export (Excel via vendored SheetJS) ----
const USER_EXPORT_COLS = ['姓名', '登录账号', '手机号', '角色', '部门', '班组', '工种', '状态', '所属项目点'];
const ROLE_LABEL = { admin: '超级管理员', manager: '部门/班组管理员', worker: '普通员工' };
function userToExportRow(u) {
  return {
    '姓名': u.name, '登录账号': u.username, '手机号': u.phone,
    '角色': ROLE_LABEL[u.role] || u.role, '部门': u.department, '班组': u.teamName,
    '工种': u.jobType || '', '状态': u.status === 'active' ? '启用' : '禁用',
    '所属项目点': (u.siteIds || []).map((id) => { const s = S.sites.find((x) => x._id === id); return s ? s.siteName : ''; }).filter(Boolean).join('、'),
  };
}
$('exportUsersBtn').addEventListener('click', async () => {
  readUserFilters(false);
  const p = S.usersPage;
  const res = await api('listUsers', { page: 1, pageSize: 0, keyword: p.keyword, departmentId: p.departmentId, teamId: p.teamId, role: p.role, status: p.status });
  const list = (res.data && res.data.users) || [];
  if (!list.length) return toast('没有可导出的员工账号');
  const ws = XLSX.utils.json_to_sheet(list.map(userToExportRow), { header: USER_EXPORT_COLS });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '员工账号');
  XLSX.writeFile(wb, `员工账号_${todayStr()}.xlsx`);
  toast(`已导出 ${list.length} 个员工账号`);
});
$('downloadUserTplBtn').addEventListener('click', () => {
  const cols = [...USER_EXPORT_COLS, '密码'];
  const ws = XLSX.utils.json_to_sheet([], { header: cols });
  ws['!cols'] = cols.map(() => ({ wch: 16 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '员工账号');
  XLSX.writeFile(wb, '员工账号导入模板.xlsx');
  toast('模板已下载：密码为空时默认为 Demo@2026');
});
$('importUsersBtn').addEventListener('click', () => $('importUsersFile').click());
$('importUsersFile').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
    if (!rows.length) return toast('文件中没有数据行');
    toast(`正在导入 ${rows.length} 行…`);
    const res = await api('importUsers', { rows });
    showImportResult(res);
    if (res.code === 0) { await loadOrg(); loadUsers(); }
  } catch (err) {
    toast('导入文件读取失败：' + (err && err.message ? err.message : '未知错误'));
  }
});
function showImportResult(res) {
  const body = $('importResultBody');
  if (res.code !== 0) {
    body.innerHTML = `<p>${esc(res.message || '导入失败')}</p>`;
  } else {
    const d = res.data || {};
    const skipped = d.skipped || [];
    body.innerHTML = `
      <p><strong>${esc(res.message || '')}</strong></p>
      <p>新建部门 / 中心：${d.departmentsCreated || 0} 个；新建班组：${d.teamsCreated || 0} 个。</p>
      ${skipped.length ? `<p>跳过的行（共 ${skipped.length} 行）：</p>
      <div class="table-wrap"><table><thead><tr><th>行号</th><th>原因</th></tr></thead>
      <tbody>${skipped.map((s) => `<tr><td>${s.row}</td><td>${esc(s.reason)}</td></tr>`).join('')}</tbody></table></div>`
      : '<p>全部行均已导入，无跳过。</p>'}`;
  }
  $('importResultModal').classList.remove('hidden');
}

// ==================== 7. Settings & SMS ====================
async function loadSettings() {
  const res = await api('getSettings');
  if (res.code !== 0) return;
  $('cfgRequireEdu').checked = res.data.requireEduBeforeBriefing !== false;
  const s = res.data.sms || {};
  $('cfgSmsMode').value = s.mode || 'mock';
  $('cfgMockCode').value = s.mockCode || '123456';
  $('cfgExpireMin').value = s.expireMinutes || 5;
  $('cfgSecretId').value = s.secretId || '';
  $('cfgSecretKey').value = '';
  $('cfgSecretHint').textContent = s.hasSecretKey ? `(已存: ${s.secretKeyMasked})` : '(未配置)';
  $('cfgSdkAppId').value = s.sdkAppId || '';
  $('cfgSignName').value = s.signName || '';
  $('cfgTplId').value = s.loginTemplateId || '';
}

$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await api('saveSettings', {
    requireEduBeforeBriefing: $('cfgRequireEdu').checked,
    sms: {
      mode: $('cfgSmsMode').value, mockCode: $('cfgMockCode').value.trim(), expireMinutes: Number($('cfgExpireMin').value) || 5,
      secretId: $('cfgSecretId').value.trim(), secretKey: $('cfgSecretKey').value.trim(),
      sdkAppId: $('cfgSdkAppId').value.trim(), signName: $('cfgSignName').value.trim(), loginTemplateId: $('cfgTplId').value.trim(),
    },
  });
  toast(res.message);
  if (res.code === 0) loadSettings();
});

$('testSmsBtn').addEventListener('click', async () => {
  const phone = $('testSmsPhone').value.trim();
  if (!phone) return toast('请输入测试手机号');
  const res = await api('testSms', { phone });
  $('testSmsRes').textContent = res.code === 0 ? `测试通过：${res.message}` : `失败：${res.message}`;
  $('testSmsRes').classList.remove('hidden');
});

// ==================== 8. Audit & Password ====================
async function loadAuditLogs() {
  const res = await api('listAuditLogs');
  const logs = (res.data && res.data.logs) || [];
  $('auditTbody').innerHTML = logs.map((l) => `<tr><td>${fmtTime(l.createdAt)}</td><td><strong>${esc(l.actor)}</strong></td><td><span class="badge draft">${esc(l.actionType)}</span></td><td>${esc(l.detail)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty-cell">暂无日志</td></tr>';
}

$('pwdForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await api('changePassword', { oldPassword: $('oldPwd').value, newPassword: $('newPwd').value });
  toast(res.message);
  if (res.code === 0) $('pwdForm').reset();
});

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => $(b.dataset.close).classList.add('hidden')));

// ==================== 2b. Attendance board (2026-12-10) ====================
// READ-ONLY since 2026-12-10: derived marks come from the server (getAttendanceBoard);
// edits now happen in the confirmation sheet (section 2c). 出勤统计 = √ + 迟 + 早 + 加.
const BOARD_MARK_LIST = ['√', '休', '加', '年', '病', '事', '婚', '产', '丧', '旷', '迟', '早', '异'];
const BOARD_STAT_KEYS = ['加班', '年假', '病假', '事假', '婚假', '产假', '丧假', '旷工', '迟到', '早退', '异常', '出勤统计'];
S.board = { teamId: '', departmentId: '', yearMonth: '', data: null };

function boardKey(userId, date) { return `${userId}|${date}`; }
function boardFinalMark(emp, date) { return emp.marks[date] || ''; }
function boardStatsFor(emp, ym, daysInMonth) {
  const counts = {};
  for (const m of BOARD_MARK_LIST) counts[m] = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${ym}-${String(d).padStart(2, '0')}`;
    const m = boardFinalMark(emp, date);
    if (m in counts) counts[m]++;
  }
  return {
    加班: counts['加'], 年假: counts['年'], 病假: counts['病'], 事假: counts['事'], 婚假: counts['婚'], 产假: counts['产'],
    丧假: counts['丧'], 旷工: counts['旷'], 迟到: counts['迟'], 早退: counts['早'], 异常: counts['异'],
    出勤统计: counts['√'] + counts['迟'] + counts['早'] + counts['加'],
  };
}
function boardCellClass(mark) {
  if (mark === '旷') return 'm-absent';
  if (mark === '迟' || mark === '早') return 'm-late';
  if (mark === '加') return 'm-over';
  if (mark === '休') return 'm-rest';
  return '';
}
function boardInitFilters() {
  const deptSel = $('boardDeptFilter'), teamSel = $('boardTeamFilter');
  if (!deptSel || !teamSel) return;
  const mine = S.user && S.user.role === 'manager' ? myOrgIds() : { departmentId: '', teamId: '' };
  if (S.user && S.user.role === 'manager') {
    deptSel.innerHTML = `<option value="${mine.departmentId}">${esc(deptNameOf(mine.departmentId) || '本部门')}</option>`;
    deptSel.disabled = true;
    S.board.departmentId = mine.departmentId;
  } else {
    fillDeptOptions(deptSel, S.board.departmentId, '请选择部门 / 中心');
    deptSel.disabled = false;
  }
  fillTeamOptions(teamSel, S.board.departmentId || mine.departmentId, S.board.teamId, '请选择班组');
  if (S.user && S.user.role === 'manager' && mine.teamId && !S.board.teamId) {
    teamSel.value = mine.teamId;
    S.board.teamId = mine.teamId;
  }
}
async function loadBoard() {
  const teamId = $('boardTeamFilter').value;
  const ym = $('boardMonth').value;
  if (!teamId) { $('boardTable').innerHTML = '<tr><td class="empty-cell">请先选择班组</td></tr>'; $('boardCount').textContent = ''; return; }
  if (!ym) return toast('请选择月份');
  const res = await api('getAttendanceBoard', { teamId, yearMonth: ym });
  if (res.code !== 0) { toast(res.message || '加载失败'); return; }
  S.board.teamId = teamId;
  const teamRec = S.org.teams.find((t) => t._id === teamId);
  if (teamRec) S.board.departmentId = teamRec.departmentId;
  S.board.yearMonth = ym;
  S.board.data = res.data;
  renderBoard();
}
function renderBoard() {
  const d = S.board.data;
  const tbl = $('boardTable');
  if (!d) { tbl.innerHTML = ''; return; }
  const ym = d.yearMonth;
  const [yy, mm] = ym.split('-').map(Number);
  const daysInMonth = d.daysInMonth;
  const today = d.today;
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  let html = '<thead>';
  html += `<tr><td colspan="46" class="board-title">考 &nbsp; 勤 &nbsp; 表</td></tr>`;
  html += `<tr><td colspan="33" class="board-dept">部门（中心）：${esc(d.department)}</td><td colspan="13" class="board-month">${yy}年${mm}月</td></tr>`;
  html += '<tr><th rowspan="3">序号</th><th rowspan="3">日期<br/>姓名</th><th colspan="31">日 &nbsp; 期</th><th colspan="12" rowspan="2">考 &nbsp; 勤 &nbsp; 统 &nbsp; 计 &nbsp; (天）</th><th rowspan="3">签 &nbsp; 字</th></tr>';
  html += '<tr>';
  for (let day = 1; day <= 31; day++) html += `<th>${esc(WD[new Date(yy, mm - 1, day).getDay()])}</th>`;
  html += '</tr><tr>';
  for (let day = 1; day <= 31; day++) html += `<th>${day}</th>`;
  for (const k of BOARD_STAT_KEYS) html += `<th>${k}</th>`;
  html += '</tr></thead><tbody>';
  if (!d.employees.length) {
    html += '<tr><td colspan="46" class="empty-cell">该班组暂无在职员工（管理员除外）</td></tr>';
  }
  d.employees.forEach((emp, i) => {
    const stats = boardStatsFor(emp, ym, daysInMonth);
    html += `<tr data-uid="${emp._id}"><td>${i + 1}</td><td class="name-cell">${esc(emp.name)}</td>`;
    for (let day = 1; day <= 31; day++) {
      const date = `${ym}-${String(day).padStart(2, '0')}`;
      if (day > daysInMonth) { html += '<td class="day-cell future"></td>'; continue; }
      const mark = boardFinalMark(emp, date);
      const future = date > today ? ' future' : '';
      html += `<td class="day-cell ${boardCellClass(mark)}${future}" data-uid="${emp._id}" data-date="${date}">${esc(mark)}</td>`;
    }
    for (const k of BOARD_STAT_KEYS) html += `<td class="stat-cell" data-stat="${k}">${stats[k]}</td>`;
    html += '<td></td></tr>';
  });
  html += '</tbody>';
  tbl.innerHTML = html;
  $('boardCount').textContent = `共 ${d.employees.length} 人 · ${d.department} / ${d.team.name} · ${ym}`;
}

// ---- Mark picker (shared; the board is read-only, the confirmation sheet uses it) ----
let markPickerEl = null;
function markClosePicker() {
  if (markPickerEl) { markPickerEl.remove(); markPickerEl = null; }
  document.removeEventListener('click', markPickerOutside, true);
}
function markPickerOutside(e) {
  if (markPickerEl && !markPickerEl.contains(e.target)) markClosePicker();
}
// opts: { showRestore, onPick(mark) } — mark '' = blank, '__restore__' = restore snapshot.
function openMarkPicker(cell, opts) {
  markClosePicker();
  const el = document.createElement('div');
  el.className = 'mark-picker';
  let h = '';
  for (const m of BOARD_MARK_LIST) h += `<button type="button" data-mark="${m}">${m}</button>`;
  h += '<button type="button" class="wide" data-mark="">空白</button>';
  if (opts.showRestore) h += '<button type="button" class="wide restore" data-mark="__restore__">恢复快照标注</button>';
  el.innerHTML = h;
  document.body.appendChild(el);
  const rect = cell.getBoundingClientRect();
  const pw = el.offsetWidth, ph = el.offsetHeight;
  el.style.left = `${Math.max(8, Math.min(window.innerWidth - pw - 8, rect.left))}px`;
  el.style.top = `${Math.max(8, Math.min(window.innerHeight - ph - 8, rect.bottom + 4))}px`;
  markPickerEl = el;
  document.addEventListener('click', markPickerOutside, true);
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mark]');
    if (!btn) return;
    markClosePicker();
    opts.onPick(btn.dataset.mark);
  });
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') markClosePicker(); });

$('boardDeptFilter').addEventListener('change', () => {
  S.board.departmentId = $('boardDeptFilter').value;
  S.board.teamId = '';
  fillTeamOptions($('boardTeamFilter'), S.board.departmentId, '', '请选择班组');
});
$('boardTeamFilter').addEventListener('change', () => { S.board.teamId = $('boardTeamFilter').value; });
$('boardQueryBtn').addEventListener('click', loadBoard);
$('boardExportBtn').addEventListener('click', async () => {
  if (!S.board.data) return toast('请先查询考勤看板');
  try {
    await boardExportExcel();
  } catch (err) {
    console.error(err);
    toast('导出失败：' + (err.message || '未知错误'));
  }
});

// ==================== Board Excel export (SheetJS + print patch) ====================
// SheetJS CE 0.20.3 cannot write print titles / row breaks / page setup / cell styles
// (those strings do not exist in the bundle), so the export builds the sheet with SheetJS
// and then patches the xlsx (stored zip entries): pageSetup landscape A4 + fit-to-width,
// manual row breaks every 10 people, Excel dropdown validation on day cells, and the
// template's styles. The header block repeats before each 10-person group, so every
// printed page carries the header; note + sign-off appear on the last page only.
const BOARD_STAT_LABELS = ['加班', '年假', '病假', '事假', '婚假', '产假', '丧假', '旷工', '迟到', '早退', '异常', '出勤统计'];
const BOARD_STAT_MARKS = ['加', '年', '病', '事', '婚', '产', '丧', '旷', '迟', '早', '异', null];
const BOARD_NOTE_TEXT = '   注：上班√  、  休假：休   、  加班：加   、  年假：年  、   病假：病  、  事假：事  、  婚假：婚  、  产假：产  、  丧假：丧  、    旷工：旷  、  迟到：迟  、   早退：早  、   异常考勤：异  .';
const BOARD_STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy&quot;年&quot;m&quot;月&quot;;@"/><numFmt numFmtId="165" formatCode="aaa;@"/></numFmts>'
  + '<fonts count="6">'
  + '<font><sz val="11"/><color theme="1"/><name val="宋体"/><charset val="134"/><scheme val="minor"/></font>'
  + '<font><sz val="28"/><color theme="1"/><name val="微软雅黑"/><charset val="134"/></font>'
  + '<font><b/><sz val="16"/><color theme="1"/><name val="微软雅黑"/><charset val="134"/></font>'
  + '<font><b/><sz val="13"/><color theme="1"/><name val="微软雅黑"/><charset val="134"/></font>'
  + '<font><sz val="13"/><color theme="1"/><name val="微软雅黑"/><charset val="134"/></font>'
  + '<font><b/><sz val="12"/><color theme="1"/><name val="微软雅黑"/><charset val="134"/></font>'
  + '</fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>'
  + '<border><left style="medium"/><right style="medium"/><top style="medium"/><bottom style="medium"/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="11">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>'
  + '<xf numFmtId="164" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="165" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '</cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + '<dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleMedium4"/>'
  + '</styleSheet>';
const BOARD_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
  return t;
})();
function boardCrc32(u8) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < u8.length; i++) c = BOARD_CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function boardParseZip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('无法解析 xlsx 文件');
  const count = dv.getUint16(eocd + 10, true);
  let cdOff = dv.getUint32(eocd + 16, true);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(cdOff, true) !== 0x02014b50) throw new Error('无法解析 xlsx 文件');
    const method = dv.getUint16(cdOff + 10, true);
    const nlen = dv.getUint16(cdOff + 28, true);
    const elen = dv.getUint16(cdOff + 30, true);
    const clen = dv.getUint16(cdOff + 32, true);
    const name = new TextDecoder().decode(buf.subarray(cdOff + 46, cdOff + 46 + nlen));
    const lho = dv.getUint32(cdOff + 42, true);
    if (dv.getUint32(lho, true) !== 0x04034b50) throw new Error('无法解析 xlsx 文件');
    const dataOff = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const csize = dv.getUint32(cdOff + 20, true);
    entries.push({ name, method, modTime: dv.getUint16(cdOff + 12, true), modDate: dv.getUint16(cdOff + 14, true), raw: buf.subarray(dataOff, dataOff + csize) });
    cdOff += 46 + nlen + elen + clen;
  }
  return entries;
}
function boardBuildZip(entries) {
  const enc = new TextEncoder();
  const chunks = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const data = e.data, crc = boardCrc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true); lh.setUint16(10, e.modTime || 0, true); lh.setUint16(12, e.modDate || 0x21, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, nameBytes.length, true); lh.setUint16(28, 0, true);
    chunks.push(new Uint8Array(lh.buffer), nameBytes, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, e.modTime || 0, true); ch.setUint16(14, e.modDate || 0x21, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, nameBytes.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true);
    ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true); eocd.setUint16(8, entries.length, true); eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, cdSize, true); eocd.setUint32(16, offset, true); eocd.setUint16(20, 0, true);
  const parts = [...chunks, ...central, new Uint8Array(eocd.buffer)];
  const out = new Uint8Array(parts.reduce((a, c) => a + c.length, 0));
  let p = 0;
  for (const c of parts) { out.set(c, p); p += c.length; }
  return out;
}
function boardColToNum(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
function boardStyleForCell(row, col, layout) {
  for (const b of layout.blocks) {
    if (row === b.titleRow) return 1;
    if (row === b.deptRow) return col === 35 ? 3 : 2;
    if (row === b.h1) return col === 2 ? 5 : 4;
    if (row === b.h2) return 6;
    if (row === b.h3) return 4;
    if (row >= b.firstPerson && row <= b.lastPerson) return col === 46 ? 7 : 4;
  }
  if (row === layout.noteRow) return 8;
  if (row === layout.signRow) return col === 2 ? 9 : 10;
  return 0;
}
function boardPatchSheetXml(xml, breakRows, validationRanges, layout) {
  let dv = '';
  if (validationRanges.length) {
    dv = `<dataValidations count="${validationRanges.length}">`
      + validationRanges.map((sq) => `<dataValidation type="list" allowBlank="1" showDropDown="1" showErrorMessage="1" sqref="${sq}"><formula1>"√,休,加,年,病,事,婚,产,丧,旷,迟,早,异"</formula1></dataValidation>`).join('')
      + '</dataValidations>';
  }
  const idx = xml.indexOf('</mergeCells>');
  if (idx < 0) throw new Error('导出失败：工作表结构异常');
  xml = xml.slice(0, idx + '</mergeCells>'.length) + dv + xml.slice(idx + '</mergeCells>'.length);
  const pm = xml.match(/<pageMargins[^>]*\/>/);
  if (!pm) throw new Error('导出失败：工作表结构异常');
  let rb = '';
  if (breakRows.length) {
    rb = `<rowBreaks count="${breakRows.length}" manualBreakCount="${breakRows.length}">`
      + breakRows.map((id) => `<brk id="${id}" man="1" max="16383" min="0"/>`).join('') + '</rowBreaks>';
  }
  xml = xml.replace(pm[0], `<pageMargins left="0.0784722222222222" right="0.118055555555556" top="0.236111111111111" bottom="0.0784722222222222" header="0.236111111111111" footer="0.0784722222222222"/><pageSetup paperSize="9" scale="62" orientation="landscape" fitToWidth="1" fitToHeight="0"/>${rb}`);
  xml = xml.replace(/<ignoredErrors>[\s\S]*?<\/ignoredErrors>/, '');
  xml = xml.replace(/<worksheet([^>]*)>/, '<worksheet$1><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
  xml = xml.replace(/<c r="([A-Z]+)(\d+)"([^>]*)>/g, (m, letters, rowNum, rest) => {
    const xf = boardStyleForCell(parseInt(rowNum, 10) - 1, boardColToNum(letters), layout);
    return `<c r="${letters}${rowNum}" s="${xf}"${rest.replace(/\s*s="\d+"/, '')}>`;
  });
  return xml;
}
function boardBuildWorkbook(department, year, month, people) {
  const ws = {};
  const groups = [];
  for (let i = 0; i < people.length; i += 10) groups.push(people.slice(i, i + 10));
  if (!groups.length) groups.push([]);
  const merges = [], rows = [], blocks = [];
  const breakRows = [], validationRanges = [];
  let r = 0;
  const set = (row, col, cell) => { ws[XLSX.utils.encode_cell({ r: row, c: col })] = cell; };
  const COL_B = 1, COL_C = 2, COL_D = 3, COL_AH = 33, COL_AI = 34, COL_AT = 45, COL_AU = 46;
  const hdr = { font: { name: '微软雅黑', sz: 13, bold: true }, alignment: { horizontal: 'center', vertical: 'center' }, border: { left: { style: 'medium' }, right: { style: 'medium' }, top: { style: 'medium' }, bottom: { style: 'medium' } } };
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  for (let g = 0; g < groups.length; g++) {
    const grp = groups[g];
    const rTitle = r, rDept = r + 1, rH1 = r + 2, rH2 = r + 3, rH3 = r + 4;
    set(rTitle, COL_B, { t: 's', v: '考               勤                表' });
    merges.push({ s: { r: rTitle, c: COL_B }, e: { r: rTitle, c: COL_AU } });
    set(rDept, COL_B, { t: 's', v: `部门（中心）：${department}` });
    merges.push({ s: { r: rDept, c: COL_B }, e: { r: rDept, c: COL_AH } });
    set(rDept, 35, { t: 'n', v: Math.round((Date.UTC(year, month - 1, 1) - Date.UTC(1899, 11, 30)) / 86400000), z: 'yyyy"年"m"月"' });
    merges.push({ s: { r: rDept, c: 35 }, e: { r: rDept, c: COL_AU } });
    set(rH1, COL_B, { t: 's', v: '序号' });
    merges.push({ s: { r: rH1, c: COL_B }, e: { r: rH1 + 2, c: COL_B } });
    set(rH1, COL_C, { t: 's', v: '       日期\n姓名               ' });
    merges.push({ s: { r: rH1, c: COL_C }, e: { r: rH1 + 2, c: COL_C } });
    set(rH1, COL_D, { t: 's', v: '日                                                                                        期' });
    merges.push({ s: { r: rH1, c: COL_D }, e: { r: rH1, c: COL_AH } });
    set(rH1, COL_AI, { t: 's', v: '考   勤   统   计   (天）' });
    merges.push({ s: { r: rH1, c: COL_AI }, e: { r: rH1 + 1, c: COL_AT } });
    set(rH1, COL_AU, { t: 's', v: '签   字' });
    merges.push({ s: { r: rH1, c: COL_AU }, e: { r: rH1 + 2, c: COL_AU } });
    for (let day = 1; day <= 31; day++) {
      const c = COL_D + day - 1;
      if (day <= 30) set(rH2, c, { t: 's', v: WD[new Date(year, month - 1, day).getDay()] });
      else set(rH2, c, { t: 'n', f: `DATE(YEAR($AJ$${rDept + 1}),MONTH($AJ$${rDept + 1}),COLUMN(AE$1))`, z: 'aaa;@' });
      set(rH3, c, { t: 'n', v: day });
    }
    for (let s = 0; s < 12; s++) set(rH3, COL_AI + s, { t: 's', v: BOARD_STAT_LABELS[s] });
    rows.push({ hpt: 52 }, { hpt: 45 }, { hpt: 25 }, { hpt: 37 }, { hpt: 45 });
    blocks.push({ titleRow: rTitle, deptRow: rDept, h1: rH1, h2: rH2, h3: rH3, firstPerson: r + 5, lastPerson: r + 5 + grp.length - 1 });
    r += 5;
    const firstPersonRow = r;
    grp.forEach((p, i) => {
      const row = r + i, rr = row + 1;
      set(row, COL_B, { t: 'n', v: g * 10 + i + 1 });
      set(row, COL_C, { t: 's', v: p.name });
      for (let day = 0; day < 31; day++) set(row, COL_D + day, { t: 's', v: p.marks[day] || '' });
      for (let s = 0; s < 11; s++) set(row, COL_AI + s, { t: 'n', f: `COUNTIF(D${rr}:AH${rr},"${BOARD_STAT_MARKS[s]}")` });
      set(row, COL_AT, { t: 'n', f: `COUNTIF(D${rr}:AH${rr},"√")+COUNTIF(D${rr}:AH${rr},"迟")+COUNTIF(D${rr}:AH${rr},"早")+COUNTIF(D${rr}:AH${rr},"加")` });
      // Signature column: blank on the board (hand-sign after printing); the confirmation
      // sheet passes p.sig = '已签' for signed rows (SheetJS cannot embed images).
      set(row, COL_AU, { t: 's', v: p.sig || '' });
      rows.push({ hpt: 61 });
    });
    r += grp.length;
    if (grp.length) validationRanges.push(`D${firstPersonRow + 1}:AH${r}`);
    if (g < groups.length - 1) breakRows.push(r);
  }
  const rNote = r, rSign = r + 1;
  set(rNote, COL_B, { t: 's', v: BOARD_NOTE_TEXT });
  set(rSign, COL_C, { t: 's', v: '记工员：' });
  set(rSign, 13, { t: 's', v: '部门（中心）审核：' });
  set(rSign, 29, { t: 's', v: '人劳部门审核：' });
  rows.push({ hpt: 45 }, { hpt: 45 });
  r += 2;
  ws['!ref'] = `A1:AU${r}`;
  ws['!merges'] = merges;
  ws['!rows'] = rows;
  const widths = [3.04807692307692, 4.375, 11.1057692307692];
  for (let i = 0; i < 31; i++) widths.push(4.33653846153846);
  for (let i = 0; i < 11; i++) widths.push(5);
  widths.push(6.11538461538461, 21.25);
  ws['!cols'] = widths.map((w) => ({ wch: Math.max(0, w - 0.83203125) }));
  ws['!margins'] = { left: 0.0784722222222222, right: 0.118055555555556, top: 0.236111111111111, bottom: 0.0784722222222222, header: 0.236111111111111, footer: 0.0784722222222222 };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '考勤表');
  return { wb, breakRows, validationRanges, layout: { blocks, noteRow: rNote, signRow: rSign } };
}
async function boardExportExcel() {
  const d = S.board.data;
  const ym = d.yearMonth;
  const [yy, mm] = ym.split('-').map(Number);
  const people = d.employees.map((emp) => {
    const marks = [];
    for (let day = 1; day <= 31; day++) {
      const date = `${ym}-${String(day).padStart(2, '0')}`;
      marks.push(day > d.daysInMonth ? '' : boardFinalMark(emp, date));
    }
    return { name: emp.name, marks };
  });
  const { wb, breakRows, validationRanges, layout } = boardBuildWorkbook(d.department, yy, mm, people);
  const raw = XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: false });
  const entries = boardParseZip(new Uint8Array(raw));
  const sheetEntry = entries.find((e) => e.name === 'xl/worksheets/sheet1.xml');
  if (!sheetEntry) throw new Error('导出失败：工作表结构异常');
  if (sheetEntry.method !== 0) throw new Error('导出失败：工作表压缩方式异常');
  const xmlText = new TextDecoder().decode(sheetEntry.raw);
  const patched = boardPatchSheetXml(xmlText, breakRows, validationRanges, layout);
  const out = boardBuildZip(entries.map((e) => {
    if (e.name === 'xl/worksheets/sheet1.xml') return { name: e.name, data: new TextEncoder().encode(patched), modTime: e.modTime, modDate: e.modDate };
    if (e.name === 'xl/styles.xml') return { name: e.name, data: new TextEncoder().encode(BOARD_STYLES_XML), modTime: e.modTime, modDate: e.modDate };
    return { name: e.name, data: new Uint8Array(e.raw), modTime: e.modTime, modDate: e.modDate };
  }));
  const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '_');
  const fname = `考勤表_${safe(d.department)}_${safe(d.team.name)}_${ym}.xlsx`;
  const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fname;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast(`已导出 ${fname}`);
}

// ==================== 2c. Attendance confirmation sheets （签到表确认） (2026-12-10) ====================
// The board is read-only. A confirmation sheet is an INDEPENDENT snapshot copy of the
// board's derived marks for a team/month: editing it never changes the board, and later
// punch changes never change an existing sheet. Draft = editable; pushed = awaiting
// signatures; completed = everyone signed. Dirty edits: S.confirm.dirty['userId|date'].
S.confirm = { list: [], current: null, dirty: {}, departmentId: '', teamId: '', yearMonth: '' };
function confirmKey(userId, date) { return `${userId}|${date}`; }
function confirmFinalMark(row, date) {
  const k = confirmKey(row.userId, date);
  if (k in S.confirm.dirty) return S.confirm.dirty[k];
  return row.marks[date] || '';
}
function confirmStatsFor(row, ym, daysInMonth) {
  const counts = {};
  for (const m of BOARD_MARK_LIST) counts[m] = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${ym}-${String(d).padStart(2, '0')}`;
    const m = confirmFinalMark(row, date);
    if (m in counts) counts[m]++;
  }
  return {
    加班: counts['加'], 年假: counts['年'], 病假: counts['病'], 事假: counts['事'], 婚假: counts['婚'], 产假: counts['产'],
    丧假: counts['丧'], 旷工: counts['旷'], 迟到: counts['迟'], 早退: counts['早'], 异常: counts['异'],
    出勤统计: counts['√'] + counts['迟'] + counts['早'] + counts['加'],
  };
}
function confirmInitFilters() {
  const deptSel = $('confirmDeptFilter'), teamSel = $('confirmTeamFilter');
  if (!deptSel || !teamSel) return;
  const mine = S.user && S.user.role === 'manager' ? myOrgIds() : { departmentId: '', teamId: '' };
  if (S.user && S.user.role === 'manager') {
    deptSel.innerHTML = `<option value="${mine.departmentId}">${esc(deptNameOf(mine.departmentId) || '本部门')}</option>`;
    deptSel.disabled = true;
    S.confirm.departmentId = mine.departmentId;
  } else {
    fillDeptOptions(deptSel, S.confirm.departmentId, '请选择部门 / 中心');
    deptSel.disabled = false;
  }
  fillTeamOptions(teamSel, S.confirm.departmentId || mine.departmentId, S.confirm.teamId, '请选择班组');
  if (S.user && S.user.role === 'manager' && mine.teamId && !S.confirm.teamId) {
    teamSel.value = mine.teamId;
    S.confirm.teamId = mine.teamId;
  }
}
function confirmStatusLabel(c) {
  if (c.status === 'draft') return '草稿（可修改）';
  if (c.status === 'pending_sign') return `待签字（${c.signed}/${c.total} 已签）`;
  if (c.status === 'completed') return `已完成（${c.signed}/${c.total} 已签）`;
  return c.status;
}
async function loadConfirmations() {
  const res = await api('listAttendanceConfirmations');
  S.confirm.list = (res.data && res.data.confirmations) || [];
  $('confirmListTbody').innerHTML = S.confirm.list.map((c) => `
    <tr>
      <td><strong>${esc(c.teamName)}</strong></td>
      <td>${esc(c.departmentName || '-')}</td>
      <td>${esc(c.yearMonth)}</td>
      <td>${esc(confirmStatusLabel(c))}</td>
      <td>${fmtTime(c.createdAt)}</td>
      <td>${esc(c.createdBy || '-')}</td>
      <td><button class="btn btn-secondary btn-sm" onclick="openConfirmation('${c._id}')">查看 / 修改</button></td>
    </tr>`).join('') || '<tr><td colspan="7" class="empty-cell">暂无签到表确认，请先选班组和月份发起</td></tr>';
}
$('confirmDeptFilter').addEventListener('change', () => {
  S.confirm.departmentId = $('confirmDeptFilter').value;
  S.confirm.teamId = '';
  fillTeamOptions($('confirmTeamFilter'), S.confirm.departmentId, '', '请选择班组');
});
$('confirmTeamFilter').addEventListener('change', () => { S.confirm.teamId = $('confirmTeamFilter').value; });
$('confirmCreateBtn').addEventListener('click', async () => {
  const teamId = $('confirmTeamFilter').value;
  const ym = $('confirmMonth').value;
  if (!teamId) return toast('请先选择班组');
  if (!ym) return toast('请选择月份');
  const res = await api('createAttendanceConfirmation', { teamId, yearMonth: ym });
  toast(res.message || '已创建');
  if (res.code !== 0) return;
  await loadConfirmations();
  if (res.data && res.data.confirmation) openConfirmation(res.data.confirmation._id);
});
window.openConfirmation = async (id) => {
  const res = await api('getAttendanceConfirmation', { confirmationId: id });
  if (res.code !== 0) return toast(res.message || '加载失败');
  S.confirm.current = res.data.confirmation;
  S.confirm.dirty = {};
  renderConfirmTable();
  $('confirmDetail').classList.remove('hidden');
  $('confirmDetail').scrollIntoView({ behavior: 'smooth', block: 'start' });
};
function renderConfirmTable() {
  const c = S.confirm.current;
  const tbl = $('confirmTable');
  if (!c) { tbl.innerHTML = ''; return; }
  const ym = c.yearMonth;
  const [yy, mm] = ym.split('-').map(Number);
  const daysInMonth = new Date(yy, mm, 0).getDate();
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const editable = c.status === 'draft';
  $('confirmDetailTitle').textContent = `${c.departmentName} / ${c.teamName} · ${ym} 签到表确认`;
  $('confirmDetailSub').textContent = c.status === 'draft'
    ? '草稿状态：可点击日期格修改标注，保存后推送给全员签字确认'
    : c.status === 'pending_sign'
      ? `已推送，等待签字（${c.rows.filter((r) => r.signed).length}/${c.rows.length} 已签）。推送后不可再修改，如需改请重新发起一份`
      : `已完成：${c.rows.length} 人全部签字确认`;
  $('confirmSaveBtn').classList.toggle('hidden', !editable);
  $('confirmPushBtn').classList.toggle('hidden', !editable);
  let html = '<thead>';
  html += `<tr><td colspan="46" class="board-title">考 &nbsp; 勤 &nbsp; 表（签到确认）</td></tr>`;
  html += `<tr><td colspan="33" class="board-dept">部门（中心）：${esc(c.departmentName)}</td><td colspan="13" class="board-month">${yy}年${mm}月</td></tr>`;
  html += '<tr><th rowspan="3">序号</th><th rowspan="3">日期<br/>姓名</th><th colspan="31">日 &nbsp; 期</th><th colspan="12" rowspan="2">考 &nbsp; 勤 &nbsp; 统 &nbsp; 计 &nbsp; (天）</th><th rowspan="3">签 &nbsp; 字</th></tr>';
  html += '<tr>';
  for (let day = 1; day <= 31; day++) html += `<th>${esc(WD[new Date(yy, mm - 1, day).getDay()])}</th>`;
  html += '</tr><tr>';
  for (let day = 1; day <= 31; day++) html += `<th>${day}</th>`;
  for (const k of BOARD_STAT_KEYS) html += `<th>${k}</th>`;
  html += '</tr></thead><tbody>';
  if (!c.rows.length) html += '<tr><td colspan="46" class="empty-cell">暂无人员</td></tr>';
  c.rows.forEach((row, i) => {
    const stats = confirmStatsFor(row, ym, daysInMonth);
    html += `<tr data-uid="${row.userId}"><td>${i + 1}</td><td class="name-cell">${esc(row.name)}</td>`;
    for (let day = 1; day <= 31; day++) {
      const date = `${ym}-${String(day).padStart(2, '0')}`;
      if (day > daysInMonth) { html += '<td class="day-cell future"></td>'; continue; }
      const mark = confirmFinalMark(row, date);
      const edited = confirmKey(row.userId, date) in S.confirm.dirty;
      html += `<td class="day-cell ${boardCellClass(mark)}${edited ? ' overridden' : ''}" data-uid="${row.userId}" data-date="${date}">${esc(mark)}</td>`;
    }
    for (const k of BOARD_STAT_KEYS) html += `<td class="stat-cell" data-stat="${k}">${stats[k]}</td>`;
    html += `<td>${row.signed && row.signature ? `<img src="${row.signature}" class="sig-thumb" alt="已签" />` : (row.signed ? '已签' : '未签')}</td></tr>`;
  });
  html += '</tbody>';
  tbl.innerHTML = html;
  const dirtyCount = Object.keys(S.confirm.dirty).length;
  $('confirmCount').textContent = `共 ${c.rows.length} 人 · ${c.rows.filter((r) => r.signed).length} 人已签${dirtyCount ? ` · 已修改 ${dirtyCount} 处（未保存）` : ''}`;
}
function confirmRefreshRowStats(row) {
  const c = S.confirm.current;
  const stats = confirmStatsFor(row, c.yearMonth, new Date(Number(c.yearMonth.split('-')[0]), Number(c.yearMonth.split('-')[1]), 0).getDate());
  const tr = document.querySelector(`#confirmTable tbody tr[data-uid="${row.userId}"]`);
  if (!tr) return;
  tr.querySelectorAll('td.stat-cell').forEach((td) => { td.textContent = stats[td.dataset.stat]; });
  const dirtyCount = Object.keys(S.confirm.dirty).length;
  $('confirmCount').textContent = `共 ${c.rows.length} 人 · ${c.rows.filter((r) => r.signed).length} 人已签${dirtyCount ? ` · 已修改 ${dirtyCount} 处（未保存）` : ''}`;
}
$('confirmTable').addEventListener('click', (e) => {
  const c = S.confirm.current;
  if (!c || c.status !== 'draft') return;
  const cell = e.target.closest('td.day-cell');
  if (!cell || cell.classList.contains('future') || !cell.dataset.date) return;
  const row = c.rows.find((x) => x.userId === cell.dataset.uid);
  if (!row) return;
  const date = cell.dataset.date;
  openMarkPicker(cell, {
    showRestore: true,
    onPick: (choice) => {
      const k = confirmKey(row.userId, date);
      if (choice === '__restore__') S.confirm.dirty[k] = (row.snapshot && row.snapshot[date]) || '';
      else S.confirm.dirty[k] = choice;
      const mark = confirmFinalMark(row, date);
      cell.textContent = mark;
      cell.className = `day-cell ${boardCellClass(mark)} overridden`;
      confirmRefreshRowStats(row);
    },
  });
});
$('confirmSaveBtn').addEventListener('click', async () => {
  const c = S.confirm.current;
  if (!c) return toast('请先打开一份签到表确认');
  const keys = Object.keys(S.confirm.dirty);
  if (!keys.length) return toast('没有未保存的修改');
  const marks = keys.map((k) => {
    const [userId, date] = k.split('|');
    return { userId, date, mark: S.confirm.dirty[k] };
  });
  const res = await api('saveConfirmationMarks', { confirmationId: c._id, marks });
  toast(res.message || '已保存');
  if (res.code === 0) await openConfirmation(c._id);
});
$('confirmPushBtn').addEventListener('click', async () => {
  const c = S.confirm.current;
  if (!c) return toast('请先打开一份签到表确认');
  if (Object.keys(S.confirm.dirty).length) return toast('还有未保存的修改，请先点“保存修改”');
  if (!confirm(`确定推送 ${c.teamName} ${c.yearMonth} 的签到表给 ${c.rows.length} 人签字确认吗？推送后不可再修改。`)) return;
  const res = await api('pushAttendanceConfirmation', { confirmationId: c._id });
  toast(res.message || '已推送');
  if (res.code === 0) { await loadConfirmations(); await openConfirmation(c._id); }
});
$('confirmExportBtn').addEventListener('click', async () => {
  const c = S.confirm.current;
  if (!c) return toast('请先打开一份签到表确认');
  try {
    const ym = c.yearMonth;
    const [yy, mm] = ym.split('-').map(Number);
    const daysInMonth = new Date(yy, mm, 0).getDate();
    const people = c.rows.map((row) => {
      const marks = [];
      for (let day = 1; day <= 31; day++) {
        const date = `${ym}-${String(day).padStart(2, '0')}`;
        marks.push(day > daysInMonth ? '' : confirmFinalMark(row, date));
      }
      return { name: row.name, marks, sig: row.signed ? '已签' : '' };
    });
    const { wb, breakRows, validationRanges, layout } = boardBuildWorkbook(c.departmentName, yy, mm, people);
    const raw = XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: false });
    const entries = boardParseZip(new Uint8Array(raw));
    const sheetEntry = entries.find((e) => e.name === 'xl/worksheets/sheet1.xml');
    if (!sheetEntry) throw new Error('导出失败：工作表结构异常');
    if (sheetEntry.method !== 0) throw new Error('导出失败：工作表压缩方式异常');
    const xmlText = new TextDecoder().decode(sheetEntry.raw);
    const patched = boardPatchSheetXml(xmlText, breakRows, validationRanges, layout);
    const out = boardBuildZip(entries.map((e) => {
      if (e.name === 'xl/worksheets/sheet1.xml') return { name: e.name, data: new TextEncoder().encode(patched), modTime: e.modTime, modDate: e.modDate };
      if (e.name === 'xl/styles.xml') return { name: e.name, data: new TextEncoder().encode(BOARD_STYLES_XML), modTime: e.modTime, modDate: e.modDate };
      return { name: e.name, data: new Uint8Array(e.raw), modTime: e.modTime, modDate: e.modDate };
    }));
    const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '_');
    const fname = `签到确认表_${safe(c.departmentName)}_${safe(c.teamName)}_${ym}.xlsx`;
    const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    const dirtyCount = Object.keys(S.confirm.dirty).length;
    toast(dirtyCount ? `已导出 ${fname}（含 ${dirtyCount} 处未保存的修改，请记得点“保存修改”）` : `已导出 ${fname}`);
  } catch (err) {
    console.error(err);
    toast('导出失败：' + (err.message || '未知错误'));
  }
});


// ---- Print the PDF preview modal ONLY (no webpage) via a hidden iframe ----
// window.print() on the main page prints the whole admin UI behind the modal, so the
// modal's print button renders only the sheet HTML + its stylesheet into a hidden
// iframe and prints that window. Orientation: landscape A4 for confirmation sheets,
// portrait A4 for the briefing sheets.
function printPdfModal() {
  const content = document.getElementById('pdfContent').innerHTML;
  if (!content.trim()) return toast('没有可打印的内容');
  const isConfirm = !!document.querySelector('#pdfContent .confirm-print-sheet');
  const pageCss = isConfirm
    ? '@page { size: A4 landscape; margin: 8mm 10mm; }'
    : '@page { size: A4 portrait; margin: 10mm; }';
  let frame = document.getElementById('printFrame');
  if (!frame) {
    frame = document.createElement('iframe');
    frame.id = 'printFrame';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    document.body.appendChild(frame);
  }
  const cssHref = [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href).find((h) => h.includes('/styles.css')) || 'styles.css';
  const doc = '<!DOCTYPE html><html><head><meta charset="utf-8">'
    + '<link rel="stylesheet" href="' + cssHref + '">'
    + '<style>' + pageCss + '</style>'
    + '</head><body>' + content + '</body></html>';
  const win = frame.contentWindow;
  win.document.open();
  win.document.write(doc);
  win.document.close();
  const t0 = Date.now();
  const tryPrint = () => {
    const imgsReady = [...win.document.images].every((im) => im.complete);
    const cssReady = win.document.styleSheets.length > 0;
    if ((imgsReady && cssReady) || Date.now() - t0 > 4000) {
      win.focus();
      win.print();
    } else {
      setTimeout(tryPrint, 120);
    }
  };
  setTimeout(tryPrint, 120);
}
window.printPdfModal = printPdfModal;

function buildConfirmPdfHtml() {
  const c = S.confirm.current;
  if (!c) return '';
  const ym = c.yearMonth;
  const [yy, mm] = ym.split('-').map(Number);
  const daysInMonth = new Date(yy, mm, 0).getDate();
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const groups = [];
  for (let i = 0; i < c.rows.length; i += 10) groups.push(c.rows.slice(i, i + 10));
  if (!groups.length) groups.push([]);
  return groups.map((grp, gi) => {
    let html = '<div class="pdf-sheet confirm-print-sheet"><table class="confirm-print-table"><colgroup>';
    html += '<col style="width:2.5%"><col style="width:6.5%">';
    for (let d = 0; d < 31; d++) html += '<col style="width:1.5%">';
    for (let s = 0; s < 12; s++) html += '<col style="width:2%">';
    html += '<col style="width:20.5%"></colgroup><thead>';
    html += `<tr><td colspan="46" class="cp-title">考 &nbsp; 勤 &nbsp; 表（签到确认）</td></tr>`;
    html += `<tr><td colspan="33" class="cp-dept">部门（中心）：${esc(c.departmentName)}　班组：${esc(c.teamName)}</td><td colspan="13" class="cp-month">${yy}年${mm}月</td></tr>`;
    html += '<tr><th rowspan="3">序号</th><th rowspan="3">日期<br/>姓名</th><th colspan="31">日 &nbsp; 期</th><th colspan="12" rowspan="2">考 &nbsp; 勤 &nbsp; 统 &nbsp; 计 &nbsp; (天）</th><th rowspan="3">签 &nbsp; 字</th></tr>';
    html += '<tr>';
    for (let day = 1; day <= 31; day++) html += `<th>${esc(WD[new Date(yy, mm - 1, day).getDay()])}</th>`;
    html += '</tr><tr>';
    for (let day = 1; day <= 31; day++) html += `<th>${day}</th>`;
    for (const k of BOARD_STAT_KEYS) html += `<th>${k}</th>`;
    html += '</tr></thead><tbody>';
    if (!grp.length) html += '<tr><td colspan="46" class="cp-empty">暂无人员</td></tr>';
    grp.forEach((row, i) => {
      const stats = confirmStatsFor(row, ym, daysInMonth);
      const seq = gi * 10 + i + 1;
      html += `<tr><td>${seq}</td><td class="cp-name">${esc(row.name)}</td>`;
      for (let day = 1; day <= 31; day++) {
        const date = `${ym}-${String(day).padStart(2, '0')}`;
        if (day > daysInMonth) { html += '<td class="cp-day cp-future"></td>'; continue; }
        const mark = confirmFinalMark(row, date);
        html += `<td class="cp-day ${boardCellClass(mark)}">${esc(mark)}</td>`;
      }
      for (const k of BOARD_STAT_KEYS) html += `<td class="cp-stat">${stats[k]}</td>`;
      html += `<td class="cp-sig">${row.signed && row.signature ? `<img src="${row.signature}" class="cp-sig-img" alt="已签" />` : ''}</td></tr>`;
    });
    if (gi === groups.length - 1) {
      html += `<tr><td colspan="46" class="cp-note">${esc(BOARD_NOTE_TEXT)}</td></tr>`;
      html += `<tr><td colspan="14" class="cp-signoff">记工员：</td><td colspan="16" class="cp-signoff">部门（中心）审核：</td><td colspan="16" class="cp-signoff">人劳部门审核：</td></tr>`;
    }
    html += '</tbody></table></div>';
    return html;
  }).join('');
}

$('confirmPdfBtn').addEventListener('click', () => {
  const c = S.confirm.current;
  if (!c) return toast('请先打开一份签到表确认');
  const dirtyCount = Object.keys(S.confirm.dirty).length;
  $('pdfModalTitle').textContent = `${c.departmentName} / ${c.teamName} · ${c.yearMonth} 签到表确认（PDF 打印）`;
  $('pdfContent').innerHTML = buildConfirmPdfHtml();
  $('pdfModal').classList.add('confirm-pdf-mode');
  $('pdfModal').classList.remove('hidden');
  if (dirtyCount) toast(`正在打开打印预览（含 ${dirtyCount} 处未保存的修改，请记得点“保存修改”）`);
});

(async function boot() {
  if (S.token) {
    try {
      const res = await api('me');
      if (res.code === 0 && res.data.user && res.data.user.role !== 'worker') {
        S.user = res.data.user;
        await enterApp();
        return;
      }
    } catch (_) {}
  }
  loadCaptcha();
})();
