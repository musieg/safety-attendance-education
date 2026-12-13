const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { checkFence } = require('./geo');
const smsProvider = require('./smsProvider');

const PORT = Number(process.env.PORT) || 3100;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const ADMIN_DIR = path.join(__dirname, '..', 'web-admin');
const MOBILE_DIR = path.join(__dirname, '..', 'web-mobile');
// Optional cross-origin origin for a direct-upload channel (see README).
// Empty (default) = same-origin only. Example: CORS_ORIGIN=https://example.com
const CORS_ORIGIN = process.env.CORS_ORIGIN || '';
// Default map/site coordinates (example: Beijing). Override per deployment.
const DEFAULT_LAT = Number(process.env.DEFAULT_LAT) || 39.9042;
const DEFAULT_LNG = Number(process.env.DEFAULT_LNG) || 116.4074;

fs.mkdirSync(DATA_DIR, { recursive: true });

function makeId() { return crypto.randomBytes(12).toString('hex'); }
function makeSalt() { return crypto.randomBytes(16).toString('hex'); }
function makeToken() { return crypto.randomBytes(32).toString('hex'); }
function hashPassword(pwd, salt) { return crypto.createHash('sha256').update(`${salt}:${pwd}`).digest('hex'); }
function maskSecret(s) { return !s ? '' : s.length <= 8 ? '********' : `${s.slice(0, 4)}****${s.slice(-4)}`; }

function todayStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function nowTimeHHMM() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(11, 16);
}

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    const initial = {
      users: [],
      tokens: [],
      captchas: [],
      smsCodes: [],
      sites: [],
      attendance: [],
      courses: [],
      eduLogs: [],
      briefings: [],
      briefingSigns: [],
      settings: {
        requireEduBeforeBriefing: true, // 默认开启：要求先完成安全教育再签认交底
        sms: {
          mode: process.env.SMS_MODE || 'mock', // mock (default) | tencent | aliyun
          mockCode: '123456',
          expireMinutes: 5,
          secretId: process.env.SMS_SECRET_ID || '',
          secretKey: process.env.SMS_SECRET_KEY || '',
          sdkAppId: process.env.SMS_SDK_APP_ID || '',
          signName: process.env.SMS_SIGN_NAME || '',
          loginTemplateId: process.env.SMS_LOGIN_TEMPLATE_ID || '',
        },
      },
      auditLogs: [],
      departments: [],
      teams: [],
      attendanceMarks: [],
      attendanceConfirmations: [], // 签到表确认：每份是考勤看板某班组某月的快照副本
    };
    seedInitialData(initial);
    saveDb(initial);
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDb(dbObj) {
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(dbObj, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

function seedInitialData(dbObj) {
  const now = Date.now();
  const today = todayStr();

  // Example sites (placeholder coordinates near Beijing, GCJ-02; replace with your own)
  const site1Id = makeId();
  const site2Id = makeId();
  dbObj.sites.push(
    {
      _id: site1Id,
      siteName: '示例项目点一',
      address: '示例地址一（请在后台修改）',
      fenceType: 'circle', // circle | polygon
      lat: 39.9042,
      lng: 116.4074,
      radiusMeters: 500,
      polygon: [],
      workStartTime: '08:30',
      workEndTime: '17:30',
      allowOutsideField: true, // 允许范围外提交外勤异常
      requirePhoto: false, // 是否强制现场拍照
      status: 'active',
      createdAt: now,
    },
    {
      _id: site2Id,
      siteName: '示例项目点二',
      address: '示例地址二（请在后台修改）',
      fenceType: 'circle',
      lat: 39.9142,
      lng: 116.4174,
      radiusMeters: 300,
      polygon: [],
      workStartTime: '09:00',
      workEndTime: '18:00',
      allowOutsideField: false,
      requirePhoto: true,
      status: 'active',
      createdAt: now,
    }
  );

  // Default accounts (no self-registration)
  const addUser = (username, phone, name, pwd, role, department, teamName, jobType, siteIds) => {
    const salt = makeSalt();
    dbObj.users.push({
      _id: makeId(),
      username,
      phone,
      name,
      passwordHash: hashPassword(pwd, salt),
      salt,
      role, // admin | manager | worker
      department,
      teamName,
      jobType,
      siteIds,
      status: 'active',
      createdAt: now,
    });
  };
  addUser('admin', '13800000000', '系统管理员', 'Demo@2026', 'admin', '示例部门', '示例班组', '管理员', [site1Id, site2Id]);
  addUser('mgr01', '13800000001', '王五', 'Demo@2026', 'manager', '示例部门', '示例班组', '班组长', [site1Id]);
  addUser('worker01', '13900000001', '张三', 'Demo@2026', 'worker', '示例部门', '示例班组', '电工', [site1Id]);
  addUser('worker02', '13900000002', '李四', 'Demo@2026', 'worker', '示例部门', '示例班组', '高处作业', [site1Id]);

  // Sample daily safety education course
  dbObj.courses.push({
    _id: makeId(),
    title: '【示例】出工前临时用电与高处作业安全教育',
    contentType: 'article',
    contentBody:
      '一、进入施工现场必须正确佩戴安全帽，系好下颌带。\n' +
      '二、高处作业（2米及以上）必须规范系挂双钩安全带，严禁高挂低用。\n' +
      '三、临时用电严格执行“一机一闸一漏一箱”标准，非持证电工严禁私拉乱接。\n' +
      '四、作业前检查作业面周边隐患，发现异常立即停止作业并上报班组长。',
    videoUrl: '',
    minReadSeconds: 10,
    quizQuestions: [
      {
        question: '高处作业安全带的正确系挂原则是？',
        options: ['高挂低用', '低挂高用', '随意系挂'],
        answerIndex: 0,
      },
      {
        question: '施工现场临时用电应遵循什么原则？',
        options: ['多机共用一闸', '一机一闸一漏一箱', '无需漏电保护器'],
        answerIndex: 1,
      },
    ],
    targetDate: today,
    siteIds: [], // 空数组表示全部项目点可见
    jobTypes: [], // 空数组表示全部工种可见
    department: '',
    teamName: '',
    creatorName: '系统管理员',
    createdAt: now,
  });

  // Sample daily safety briefing document
  dbObj.briefings.push({
    _id: makeId(),
    title: `${today} 班前安全技术交底书`,
    workType: '示例作业类型',
    contentBody:
      '1. 作业内容：今日进行现场设备巡检、线路敷设及脚手架辅助安装作业。\n' +
      '2. 主要危险源：触电风险、高处坠落、物体打击及机械伤害。\n' +
      '3. 安全防护措施：全员正确佩戴安全帽、绝缘鞋及防滑手套；动火作业前必须清理周边易燃物并配备灭火器。\n' +
      '4. 应急处置：遇突发险情立即断电撤离至安全集合点，并第一时间报告项目安全员。',
    targetDate: today,
    siteIds: [],
    jobTypes: [],
    department: '',
    teamName: '',
    creatorName: '系统管理员',
    createdAt: now,
  });
}

const db = loadDb();

// ---- Org migration (2026-12-10): build departments/teams from legacy free-text
// department/teamName, and link every user to a team. Runs on every start; a no-op
// once all users have a teamId.
(function migrateOrg() {
  if (!Array.isArray(db.departments)) db.departments = [];
  if (!Array.isArray(db.teams)) db.teams = [];
  const deptByName = new Map(db.departments.map((d) => [d.name, d]));
  const teamByKey = new Map(db.teams.map((t) => [t.departmentId + '|' + t.name, t]));
  const getDept = (name) => {
    const n = String(name || '').trim() || '未分配部门';
    if (!deptByName.has(n)) {
      const d = { _id: makeId(), name: n, createdAt: Date.now() };
      db.departments.push(d);
      deptByName.set(n, d);
    }
    return deptByName.get(n);
  };
  const getTeam = (deptName, teamName) => {
    const d = getDept(deptName);
    const t = String(teamName || '').trim() || '未分配班组';
    const key = d._id + '|' + t;
    if (!teamByKey.has(key)) {
      const tm = { _id: makeId(), name: t, departmentId: d._id, createdAt: Date.now() };
      db.teams.push(tm);
      teamByKey.set(key, tm);
    }
    return teamByKey.get(key);
  };
  let changed = false;
  for (const u of db.users) {
    if (!u.teamId) {
      const tm = getTeam(u.department, u.teamName);
      u.teamId = tm._id;
      u.department = getDept(u.department).name;
      u.teamName = tm.name;
      changed = true;
    }
  }
  if (changed) saveDb(db);
})();

// ---- Attendance board marks (2026-12-10): manual overrides over derived marks ----
// NOTE (2026-12-10): the board is now read-only; overrides are no longer applied or
// saved. The collection stays (empty) for backward compatibility; edits live in the
// confirmation sheets (db.attendanceConfirmations) instead.
if (!Array.isArray(db.attendanceMarks)) db.attendanceMarks = [];
if (!Array.isArray(db.attendanceConfirmations)) db.attendanceConfirmations = [];

// ---- Course effectiveFrom migration (2026-12-10): courses created before the
// effective-time feature get effectiveFrom from their targetDate ('ALL'/empty -> always
// effective, oldest). Runs on every start; a no-op once all courses have effectiveFrom.
(function migrateCourseEffective() {
  let changed = false;
  for (const c of db.courses) {
    if (c.effectiveFrom === undefined || c.effectiveFrom === null) {
      c.effectiveFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(c.targetDate || '')) ? c.targetDate : '';
      changed = true;
    }
  }
  if (changed) saveDb(db);
})();

function logAudit(actor, actionType, detail) {
  db.auditLogs.unshift({ _id: makeId(), actor: actor || '系统', actionType, detail, createdAt: Date.now() });
  if (db.auditLogs.length > 500) db.auditLogs = db.auditLogs.slice(0, 500);
}

function generateSvgCaptcha() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  const colors = ['#0f766e', '#1d4ed8', '#b45309', '#be123c', '#334155'];
  let lines = '';
  for (let i = 0; i < 5; i++) {
    lines += `<line x1="${Math.floor(Math.random() * 120)}" y1="${Math.floor(Math.random() * 44)}" x2="${Math.floor(Math.random() * 120)}" y2="${Math.floor(Math.random() * 44)}" stroke="${colors[i % colors.length]}" stroke-opacity="0.35" stroke-width="1.5"/>`;
  }
  let texts = '';
  for (let i = 0; i < 4; i++) {
    const x = 16 + i * 25 + Math.floor(Math.random() * 4 - 2);
    const y = 30 + Math.floor(Math.random() * 6 - 3);
    const rot = Math.floor(Math.random() * 24 - 12);
    texts += `<text x="${x}" y="${y}" fill="${colors[Math.floor(Math.random() * colors.length)]}" font-family="monospace" font-size="24" font-weight="bold" transform="rotate(${rot} ${x} ${y})">${code[i]}</text>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="44" viewBox="0 0 120 44"><rect width="120" height="44" rx="6" fill="#f1f5f9"/>${lines}${texts}</svg>`;
  return { code, svgDataUri: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` };
}

function verifyToken(token) {
  if (!token) return null;
  const now = Date.now();
  const sess = db.tokens.find((t) => t.token === token && t.expiresAt > now);
  if (!sess) return null;
  const u = db.users.find((x) => x._id === sess.userId && x.status === 'active');
  if (!u) return null;
  const o = resolveUserOrg(u);
  return {
    _id: u._id,
    username: u.username,
    phone: u.phone,
    name: u.name,
    role: u.role,
    department: o.department,
    teamName: o.teamName,
    teamId: o.teamId,
    departmentId: o.departmentId,
    jobType: u.jobType || '',
    siteIds: Array.isArray(u.siteIds) ? u.siteIds : [],
  };
}

function matchesTarget(item, user, selectedSiteId, opts) {
  // Date match: either exact today or recurring ('ALL' / empty).
  // opts.ignoreDate: skip the date check (courses use effectiveFrom instead).
  // opts.ignoreJobTypes: skip the job-type check (briefings no longer target by job type).
  const today = todayStr();
  if ((!opts || !opts.ignoreDate) && item.targetDate && item.targetDate !== 'ALL' && item.targetDate !== today) return false;
  if (Array.isArray(item.siteIds) && item.siteIds.length > 0 && selectedSiteId && !item.siteIds.includes(selectedSiteId)) {
    return false;
  }
  if ((!opts || !opts.ignoreJobTypes) && Array.isArray(item.jobTypes) && item.jobTypes.length > 0 && user.jobType && !item.jobTypes.includes(user.jobType)) {
    return false;
  }
  // Org targeting: prefer teamId/departmentId, fall back to legacy name strings.
  const uo = resolveUserOrg(user);
  if (item.teamId) {
    if (uo.teamId !== String(item.teamId)) return false;
  } else if (item.departmentId) {
    if (uo.departmentId !== String(item.departmentId)) return false;
  } else {
    if (item.department && uo.department && item.department !== uo.department) return false;
    if (item.teamName && uo.teamName && item.teamName !== uo.teamName) return false;
  }
  return true;
}

// 考勤有效性：同一人同一天，上班以第一次为准，下班以最后一次为准；其余记录标记为已更新，仅作审计留存，不删除
// list 为要返回的记录，scopeList 为计算有效性时的全量范围（默认等于 list；跨天/筛选查询时应传全量 db.attendance）
// 注意：db.attendance 以 unshift 追加（数组为最新在前），同毫秒并列时按数组顺序取：上班取最早创建的，下班取最新创建的
function markEffectivePunches(list, scopeList) {
  const scope = scopeList || list;
  const groups = new Map();
  for (const a of scope) {
    const key = `${a.userId}|${a.workDate}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  const effIds = new Set();
  for (const arr of groups.values()) {
    const ins = arr.filter((a) => a.punchType === 'in');
    const outs = arr.filter((a) => a.punchType === 'out');
    if (ins.length) {
      let first = ins[0];
      for (const a of ins) if (a.punchTime <= first.punchTime) first = a;
      effIds.add(first._id);
    }
    if (outs.length) {
      let last = outs[0];
      for (const a of outs) if (a.punchTime > last.punchTime) last = a;
      effIds.add(last._id);
    }
  }
  return list.map((a) => ({ ...a, isEffective: effIds.has(a._id) }));
}

// 打卡门禁（2026-12-11）：班前安全教育与安全交底签认必须在当日上班打卡之后。
// 顺序：上班打卡 → 班前安全教育 → 安全交底签认。只认当日有效的上班打卡
// （上班取第一次；下班不算），不限项目点（位置由各环节自己的围栏检查负责）。
function hasPunchedInToday(userId) {
  const today = todayStr();
  const todays = db.attendance.filter((a) => a.userId === userId && a.workDate === today);
  if (!todays.length) return false;
  const marked = markEffectivePunches(todays, db.attendance);
  return marked.some((a) => a.punchType === 'in' && a.isEffective);
}

// ---- Attendance board (2026-12-10): one mark per person per day ----
// Derived mark rules: future days blank; effective punch-in -> √ (迟 if late, 早 if only the
// out punch is early; late+early on the same day -> 迟); no punch -> 旷 on weekdays, 休 on weekends.
// 加 (overtime) is manual-edit only, never derived. Overrides in db.attendanceMarks win.
const BOARD_MARKS = ['√', '休', '加', '年', '病', '事', '婚', '产', '丧', '旷', '迟', '早', '异'];
function boardStats(marks) {
  const c = {};
  for (const m of BOARD_MARKS) c[m] = 0;
  for (const m of marks) if (c[m] !== undefined) c[m]++;
  return {
    加班: c['加'], 年假: c['年'], 病假: c['病'], 事假: c['事'], 婚假: c['婚'], 产假: c['产'],
    丧假: c['丧'], 旷工: c['旷'], 迟到: c['迟'], 早退: c['早'], 异常: c['异'],
    // 出勤统计 = 到岗天数：√ + 迟 + 早 + 加
    出勤统计: c['√'] + c['迟'] + c['早'] + c['加'],
  };
}
function deriveDayMark(effIn, effOut, isWeekend, isFuture) {
  if (isFuture) return '';
  if (effIn) {
    if (effIn.status === 'late') return '迟';
    if (effOut && effOut.status === 'early') return '早';
    return '√';
  }
  if (effOut) {
    if (effOut.status === 'early') return '早';
    return '√';
  }
  return isWeekend ? '休' : '旷';
}

// ---- Effective education / briefing selection (2026-12-10) ----
// Course: effectiveFrom (YYYY-MM-DD) is the date the course takes effect; it stays
// effective until a newer course supersedes it. A course with no effectiveFrom
// (legacy 'ALL') is always effective but the oldest. Among the courses matching the
// user today, the one with the latest effectiveFrom wins; ties break by latest createdAt.
// Briefing: targetDate (exact day or 'ALL') is the date the briefing takes effect;
// it stays effective until a newer briefing supersedes it (no new briefing published
// => keep using the previous one). A briefing with no targetDate (legacy 'ALL') is
// always effective but the oldest. Among the briefings matching the user today, the
// one with the latest targetDate wins; ties break by latest createdAt.
function courseEffectiveFrom(c) {
  if (c.effectiveFrom !== undefined && c.effectiveFrom !== null) return String(c.effectiveFrom || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(String(c.targetDate || '')) ? c.targetDate : '';
}
function effectiveCoursesFor(user, siteId) {
  const today = todayStr();
  const list = db.courses.filter((c) => {
    if (!matchesTarget(c, user, siteId, { ignoreDate: true })) return false;
    const eff = courseEffectiveFrom(c);
    if (eff && eff > today) return false; // not yet effective
    return true;
  });
  list.sort((a, b) => {
    const ea = courseEffectiveFrom(a), eb = courseEffectiveFrom(b);
    if (ea !== eb) return eb < ea ? -1 : 1; // latest effectiveFrom first
    return (b.createdAt || 0) - (a.createdAt || 0); // latest created first
  });
  return list.slice(0, 1);
}
function briefingEffectiveDate(b) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(b.targetDate || '')) ? b.targetDate : '';
}
function effectiveBriefingsFor(user, siteId) {
  const today = todayStr();
  const list = db.briefings.filter((b) => {
    if (!matchesTarget(b, user, siteId, { ignoreDate: true, ignoreJobTypes: true })) return false;
    const eff = briefingEffectiveDate(b);
    if (eff && eff > today) return false; // not yet effective
    return true;
  });
  list.sort((a, b) => {
    const ea = briefingEffectiveDate(a), eb = briefingEffectiveDate(b);
    if (ea !== eb) return eb < ea ? -1 : 1; // latest targetDate first
    return (b.createdAt || 0) - (a.createdAt || 0); // latest created first
  });
  return list.slice(0, 1);
}

// ---- Board rows (derived marks only; shared by the board and the confirmation snapshots) ----
function buildBoardRowsFor(team, ym) {
  const [yy, mm] = ym.split('-').map(Number);
  const daysInMonth = new Date(yy, mm, 0).getDate();
  const monthStart = `${ym}-01`;
  const monthEnd = `${ym}-${String(daysInMonth).padStart(2, '0')}`;
  const today = todayStr();
  const employees = db.users
    .filter((u) => u.status === 'active' && u.role !== 'admin' && resolveUserOrg(u).teamId === team._id)
    .sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
  const empIds = new Set(employees.map((e) => e._id));
  const monthRecs = db.attendance.filter((x) => x.workDate >= monthStart && x.workDate <= monthEnd && empIds.has(x.userId));
  const marked = markEffectivePunches(monthRecs, db.attendance);
  const effByKey = new Map();
  for (const x of marked) {
    if (!x.isEffective) continue;
    const k = `${x.userId}|${x.workDate}`;
    if (!effByKey.has(k)) effByKey.set(k, {});
    effByKey.get(k)[x.punchType === 'in' ? 'in' : 'out'] = x;
  }
  return employees.map((e) => {
    const marks = {};
    const arr = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${ym}-${String(d).padStart(2, '0')}`;
      const dow = new Date(yy, mm - 1, d).getDay();
      const isWeekend = dow === 0 || dow === 6;
      const eff = effByKey.get(`${e._id}|${date}`) || {};
      const m = deriveDayMark(eff.in || null, eff.out || null, isWeekend, date > today);
      marks[date] = m;
      arr.push(m);
    }
    return { userId: e._id, name: e.name, phone: e.phone, marks, stats: boardStats(arr), signature: null, signedAt: null };
  });
}

// ---- Quiz normalization (2026-12-10) ----
// Question shape: single/judge {type, question, options, answerIndex};
// multiple {type, question, options, answerIndices:[...]}. Legacy questions without
// a type are treated as single-choice. Invalid questions are dropped; at most 10 kept.
function normalizeQuizQuestions(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list.slice(0, 10)) {
    const q = raw || {};
    const type = q.type === 'multiple' ? 'multiple' : (q.type === 'judge' ? 'judge' : 'single');
    const question = String(q.question || '').trim();
    if (!question) continue;
    let options = Array.isArray(q.options) ? q.options.map((o) => String(o == null ? '' : o).trim()) : [];
    if (type === 'judge') options = ['对', '错'];
    options = options.filter(Boolean);
    if (options.length < 2) continue;
    if (type === 'multiple') {
      let ans = Array.isArray(q.answerIndices) ? q.answerIndices.map(Number) : [];
      if (!ans.length && q.answerIndex !== undefined && q.answerIndex !== null) ans = [Number(q.answerIndex)];
      ans = [...new Set(ans.filter((n) => Number.isInteger(n) && n >= 0 && n < options.length))];
      if (!ans.length) continue;
      out.push({ type, question, options, answerIndices: ans });
    } else {
      const ai = Number(q.answerIndex);
      if (!Number.isInteger(ai) || ai < 0 || ai >= options.length) continue;
      out.push({ type, question, options, answerIndex: ai });
    }
  }
  return out;
}

// ---- Confirmation sheet helpers (2026-12-10) ----
// The list view never ships signature dataURLs (they are large); the detail view does.
function confirmSummary(c) {
  const rows = c.rows || [];
  return {
    _id: c._id, teamId: c.teamId, teamName: c.teamName, departmentId: c.departmentId,
    departmentName: c.departmentName, yearMonth: c.yearMonth, status: c.status,
    createdAt: c.createdAt, createdBy: c.createdBy, pushedAt: c.pushedAt,
    total: rows.length, signed: rows.filter((r) => r.signature).length,
  };
}
function confirmPublic(c, withSignatures) {
  const s = confirmSummary(c);
  s.rows = (c.rows || []).map((r) => ({
    userId: r.userId, name: r.name, phone: r.phone, marks: r.marks, stats: r.stats,
    signed: !!r.signature, signedAt: r.signedAt || null,
    signature: withSignatures ? (r.signature || null) : null,
    snapshot: r.snapshot || null,
  }));
  return s;
}

// ---- Org helpers (2026-12-10): users link to a team; department derives from it.
function findDept(id) { return (db.departments || []).find((d) => d._id === String(id || '')) || null; }
function findTeam(id) { return (db.teams || []).find((t) => t._id === String(id || '')) || null; }
function resolveUserOrg(u) {
  if (!u) return { teamId: '', teamName: '', departmentId: '', department: '' };
  const t = u.teamId ? findTeam(u.teamId) : null;
  if (t) {
    const d = findDept(t.departmentId);
    return { teamId: t._id, teamName: t.name, departmentId: d ? d._id : '', department: d ? d.name : (u.department || '') };
  }
  const d = u.departmentId ? findDept(u.departmentId) : null;
  if (d) return { teamId: '', teamName: u.teamName || '', departmentId: d._id, department: d.name };
  return { teamId: u.teamId || '', teamName: u.teamName || '', departmentId: u.departmentId || '', department: u.department || '' };
}
function publicUser(u) {
  const o = resolveUserOrg(u);
  return {
    _id: u._id, username: u.username, phone: u.phone, name: u.name, role: u.role,
    department: o.department, teamName: o.teamName, teamId: o.teamId, departmentId: o.departmentId,
    jobType: u.jobType || '', siteIds: Array.isArray(u.siteIds) ? u.siteIds : [],
    status: u.status, createdAt: u.createdAt,
  };
}

function canManageUserScope(actor, target) {
  if (actor.role === 'admin') return true;
  if (actor.role === 'manager') {
    const ao = resolveUserOrg(actor);
    const to = resolveUserOrg(target);
    if (ao.teamId && to.teamId && ao.teamId === to.teamId) return true;
    if (ao.departmentId && to.departmentId && ao.departmentId === to.departmentId) return true;
    // Legacy fallback for records without teamId
    if (ao.teamName && to.teamName && ao.teamName === to.teamName) return true;
    if (ao.department && to.department && ao.department === to.department) return true;
  }
  return false;
}

async function handleAction(payload) {
  const action = payload.action;
  const now = Date.now();

  if (action === 'ping') {
    return { code: 0, message: 'ok', time: now, smsMockMode: smsProvider.isMockConfig(db.settings.sms) };
  }

  if (action === 'getCaptcha') {
    db.captchas = db.captchas.filter((c) => !c.used && c.expiresAt > now).slice(-200);
    const { code, svgDataUri } = generateSvgCaptcha();
    const captchaId = makeId();
    db.captchas.push({ captchaId, code, used: false, expiresAt: now + 5 * 60 * 1000 });
    saveDb(db);
    return { code: 0, data: { captchaId, svgDataUri } };
  }

  if (action === 'getPublicConfig') {
    return {
      code: 0,
      data: {
        smsMockMode: smsProvider.isMockConfig(db.settings.sms),
        requireEduBeforeBriefing: db.settings.requireEduBeforeBriefing !== false,
      },
    };
  }

  if (action === 'sendSmsCode') {
    const phone = String(payload.phone || '').trim();
    if (!phone) return { code: 400, message: '请输入手机号' };
    const cfg = db.settings.sms || {};
    const code = smsProvider.isMockConfig(cfg) ? (cfg.mockCode || '123456') : String(Math.floor(100000 + Math.random() * 900000));
    const expMin = Math.max(1, Math.min(30, Number(cfg.expireMinutes) || 5));
    db.smsCodes = db.smsCodes.filter((s) => !s.used && s.expiresAt > now).slice(-200);
    db.smsCodes.push({ phone, code, used: false, expiresAt: now + expMin * 60 * 1000, createdAt: now });
    saveDb(db);
    const sendRes = await smsProvider.sendSmsWithConfig(cfg, phone, code, 'login');
    return { code: 0, message: sendRes.message, data: sendRes };
  }

  // ==================== Dual-Mode Login ====================
  if (action === 'login') {
    const loginType = payload.loginType === 'sms' ? 'sms' : 'password';
    const requireCaptcha = Boolean(payload.requireCaptcha);

    if (requireCaptcha) {
      const cid = String(payload.captchaId || '').trim();
      const ccode = String(payload.captchaCode || '').trim().toUpperCase();
      const cap = db.captchas.find((c) => c.captchaId === cid);
      if (!cap || cap.used || cap.expiresAt < now) return { code: 400, message: '图片验证码已过期，请刷新' };
      cap.used = true;
      saveDb(db);
      if (cap.code !== ccode) return { code: 400, message: '图片验证码错误' };
    }

    let user = null;
    if (loginType === 'sms') {
      const phone = String(payload.phone || '').trim();
      const smsCode = String(payload.smsCode || '').trim();
      if (!phone) return { code: 400, message: '请输入手机号' };
      const cfg = db.settings.sms || {};
      if (!smsProvider.isMockConfig(cfg)) {
        const rec = db.smsCodes.slice().reverse().find((s) => s.phone === phone && !s.used && s.expiresAt > now);
        if (!rec || rec.code !== smsCode) return { code: 400, message: '短信验证码错误或已过期' };
        rec.used = true;
      }
      user = db.users.find((u) => u.phone === phone);
      if (!user) return { code: 401, message: '该手机号尚未由管理员开通账号' };
    } else {
      const account = String(payload.account || payload.username || payload.phone || '').trim();
      const password = String(payload.password || '');
      if (!account || !password) return { code: 400, message: '请输入账号和密码' };
      user = db.users.find((u) => u.username === account || u.phone === account);
      if (!user || hashPassword(password, user.salt) !== user.passwordHash) {
        return { code: 401, message: '账号或密码错误' };
      }
    }

    if (user.status !== 'active') return { code: 403, message: '账号已禁用，请联系管理员' };
    // 客户端标记：mobile（手机端）/ web（PC 管理后台）；手机端同一账号只允许一个在线终端
    const client = payload.client === 'mobile' ? 'mobile' : (payload.client === 'web' ? 'web' : undefined);
    const token = makeToken();
    db.tokens = db.tokens.filter((t) => t.expiresAt > now).slice(-5000);
    if (client === 'mobile') {
      // 手机端登录时，踢掉该账号其他手机端会话（PC 端会话不受影响）
      db.tokens = db.tokens.filter((t) => !(t.userId === user._id && t.client === 'mobile'));
    }
    db.tokens.push({ token, userId: user._id, client, expiresAt: now + 30 * 24 * 3600 * 1000, createdAt: now });
    saveDb(db);

    return {
      code: 0,
      data: {
        token,
        user: {
          _id: user._id,
          username: user.username,
          phone: user.phone,
          name: user.name,
          role: user.role,
          department: user.department || '',
          teamName: user.teamName || '',
          jobType: user.jobType || '',
          siteIds: Array.isArray(user.siteIds) ? user.siteIds : [],
        },
        smsMockMode: smsProvider.isMockConfig(db.settings.sms),
      },
    };
  }

  // ==================== Auth Required ====================
  const user = verifyToken(payload.token);
  if (!user) return { code: 401, message: '登录已过期，请重新登录' };

  if (action === 'me') {
    return {
      code: 0,
      data: {
        user,
        settings: {
          requireEduBeforeBriefing: db.settings.requireEduBeforeBriefing !== false,
          smsMockMode: smsProvider.isMockConfig(db.settings.sms),
        },
      },
    };
  }

  if (action === 'changePassword') {
    const oldPwd = String(payload.oldPassword || '');
    const newPwd = String(payload.newPassword || '');
    if (newPwd.length < 6) return { code: 400, message: '新密码至少 6 位' };
    const full = db.users.find((u) => u._id === user._id);
    if (!full || hashPassword(oldPwd, full.salt) !== full.passwordHash) return { code: 400, message: '原密码不正确' };
    const salt = makeSalt();
    full.salt = salt;
    full.passwordHash = hashPassword(newPwd, salt);
    saveDb(db);
    return { code: 0, message: '密码修改成功' };
  }

  // ==================== Sites & Map Fence ====================
  if (action === 'listSites') {
    let list = db.sites.slice();
    if (user.role === 'worker' && user.siteIds.length > 0) {
      list = list.filter((s) => user.siteIds.includes(s._id));
    }
    return { code: 0, data: { sites: list } };
  }

  if (action === 'saveSite') {
    if (user.role !== 'admin' && user.role !== 'manager') return { code: 403, message: '无权限管理项目围栏' };
    const siteId = String(payload.siteId || '');
    const siteName = String(payload.siteName || '').trim();
    if (!siteName) return { code: 400, message: '项目点名称不能为空' };
    const fenceType = payload.fenceType === 'polygon' ? 'polygon' : 'circle';
    const polygon = Array.isArray(payload.polygon) ? payload.polygon : [];
    const siteObj = {
      siteName,
      address: String(payload.address || '').trim(),
      fenceType,
      lat: Number(payload.lat) || DEFAULT_LAT,
      lng: Number(payload.lng) || DEFAULT_LNG,
      radiusMeters: Math.max(20, Number(payload.radiusMeters) || 300),
      polygon,
      workStartTime: String(payload.workStartTime || '08:30'),
      workEndTime: String(payload.workEndTime || '17:30'),
      allowOutsideField: Boolean(payload.allowOutsideField),
      requirePhoto: Boolean(payload.requirePhoto),
      status: payload.status === 'disabled' ? 'disabled' : 'active',
      updatedAt: now,
    };
    if (siteId) {
      const target = db.sites.find((s) => s._id === siteId);
      if (!target) return { code: 404, message: '项目点不存在' };
      Object.assign(target, siteObj);
      logAudit(user.name, '围栏配置', `更新项目点「${siteName}」(${fenceType})`);
    } else {
      db.sites.push({ _id: makeId(), ...siteObj, createdAt: now });
      logAudit(user.name, '围栏配置', `新增项目点「${siteName}」(${fenceType})`);
    }
    saveDb(db);
    return { code: 0, message: '项目点与电子围栏已保存' };
  }

  if (action === 'deleteSite') {
    if (user.role !== 'admin') return { code: 403, message: '仅超级管理员可删除项目点' };
    db.sites = db.sites.filter((s) => s._id !== String(payload.siteId || ''));
    saveDb(db);
    return { code: 0, message: '项目点已删除' };
  }

  // ==================== Attendance Punch (GPS Verified) ====================
  if (action === 'checkLocation') {
    const site = db.sites.find((s) => s._id === String(payload.siteId || ''));
    if (!site) return { code: 404, message: '未找到项目点' };
    const check = checkFence(site, payload.lat, payload.lng, payload.coordType || 'gcj02');
    return { code: 0, data: { ...check, site } };
  }

  if (action === 'punchAttendance') {
    const siteId = String(payload.siteId || '');
    const punchType = payload.punchType === 'out' ? 'out' : 'in';
    const site = db.sites.find((s) => s._id === siteId);
    if (!site) return { code: 404, message: '请选择有效的项目点' };

    const check = checkFence(site, payload.lat, payload.lng, payload.coordType || 'gcj02');
    if (!check.valid) return { code: 400, message: check.reason };

    const isOutside = !check.inFence;
    const outsideReason = String(payload.outsideReason || '').trim();
    const photoDataUrl = String(payload.photoDataUrl || '');

    if (isOutside && !site.allowOutsideField) {
      return { code: 403, message: `${check.reason}，该项目点禁止围栏外打卡` };
    }
    if (isOutside && !outsideReason) {
      return { code: 400, message: '当前在电子围栏外，请填写外勤异常原因后再提交' };
    }
    if (site.requirePhoto && !photoDataUrl) {
      return { code: 400, message: '该项目点已开启强制现场拍照，请先拍照' };
    }

    const workDate = todayStr();
    const hhmm = nowTimeHHMM();
    // 上班打卡每天仅限一次（按人+日期，不分项目点）
    if (punchType === 'in') {
      const existIn = db.attendance.find((a) => a.userId === user._id && a.workDate === workDate && a.punchType === 'in');
      if (existIn) return { code: 400, message: `今日已完成上班打卡（${existIn.punchHHMM}），上班打卡每天仅限一次` };
    }
    let status = 'normal';
    let approvalStatus = 'approved';
    if (isOutside) {
      status = 'outside';
      approvalStatus = 'pending';
    } else if (punchType === 'in' && hhmm > (site.workStartTime || '08:30')) {
      status = 'late';
    } else if (punchType === 'out' && hhmm < (site.workEndTime || '17:30')) {
      status = 'early';
    }

    const rec = {
      _id: makeId(),
      userId: user._id,
      userName: user.name,
      phone: user.phone,
      department: user.department,
      teamName: user.teamName,
      jobType: user.jobType,
      siteId: site._id,
      siteName: site.siteName,
      workDate,
      punchType,
      punchTime: now,
      punchHHMM: hhmm,
      lat: check.lat,
      lng: check.lng,
      distanceMeters: check.distanceMeters,
      inFence: check.inFence,
      status, // normal | late | early | outside
      outsideReason,
      approvalStatus, // approved | pending | rejected
      photoDataUrl,
      createdAt: now,
    };
    db.attendance.unshift(rec);
    saveDb(db);
    return {
      code: 0,
      message: isOutside ? '已提交外勤异常打卡，等待管理员审核' : `${punchType === 'in' ? '上班' : '下班'}打卡成功`,
      data: { record: rec },
    };
  }

  if (action === 'getMyTodayStatus') {
    const today = todayStr();
    const siteId = String(payload.siteId || (user.siteIds && user.siteIds[0]) || (db.sites[0] && db.sites[0]._id) || '');
    const myPunches = markEffectivePunches(db.attendance.filter((a) => a.userId === user._id && a.workDate === today));
    // Today's education: only the latest effective course (effectiveFrom rule);
    // history courses stay in the admin list but do not pile up on the phone.
    const courses = effectiveCoursesFor(user, siteId);
    const myEduLogs = db.eduLogs.filter((l) => l.userId === user._id && l.studyDate === today);
    const doneCourseIds = new Set(myEduLogs.map((l) => l.courseId));

    // Today's briefing: only the latest published effective briefing.
    const briefings = effectiveBriefingsFor(user, siteId);
    const mySigns = db.briefingSigns.filter((s) => s.userId === user._id && s.signDate === today);
    const signedBriefingIds = new Set(mySigns.map((s) => s.briefingId));

    const allCoursesDone = courses.length === 0 || courses.every((c) => doneCourseIds.has(c._id));

    return {
      code: 0,
      data: {
        today,
        siteId,
        requireEduBeforeBriefing: db.settings.requireEduBeforeBriefing !== false,
        allCoursesDone,
        myPunches,
        courses: courses.map((c) => ({ ...c, completed: doneCourseIds.has(c._id) })),
        briefings: briefings.map((b) => ({
          ...b,
          signed: signedBriefingIds.has(b._id),
          signRecord: mySigns.find((s) => s.briefingId === b._id) || null,
        })),
      },
    };
  }

  if (action === 'getMyHistory') {
    return {
      code: 0,
      data: {
        attendance: markEffectivePunches(db.attendance.filter((a) => a.userId === user._id)).slice(0, 60),
        eduLogs: db.eduLogs.filter((l) => l.userId === user._id).slice(0, 60),
        briefingSigns: db.briefingSigns.filter((s) => s.userId === user._id).slice(0, 60),
      },
    };
  }

  // ==================== Safety Education (GPS Verified + Dept/Team Manager Scope) ====================
  if (action === 'completeSafetyEdu') {
    const courseId = String(payload.courseId || '');
    const siteId = String(payload.siteId || '');
    const durationSeconds = Number(payload.durationSeconds) || 0;
    const answers = Array.isArray(payload.answers) ? payload.answers : [];

    const course = db.courses.find((c) => c._id === courseId);
    if (!course) return { code: 404, message: '安全教育课件不存在' };
    const site = db.sites.find((s) => s._id === siteId);
    if (!site) return { code: 404, message: '请选择所属项目点' };

    // 打卡门禁：必须先完成今日上班打卡，再进行班前安全教育
    if (!hasPunchedInToday(user._id)) {
      return { code: 403, message: '请先完成今日上班打卡，再进行班前安全教育' };
    }

    const check = checkFence(site, payload.lat, payload.lng, payload.coordType || 'gcj02');
    if (!check.valid) return { code: 400, message: check.reason };
    if (!check.inFence && !site.allowOutsideField) {
      return { code: 403, message: `${check.reason}，请在项目点电子围栏内完成班前安全教育` };
    }

    if (durationSeconds < (Number(course.minReadSeconds) || 0)) {
      return { code: 400, message: `学习时长不足 ${course.minReadSeconds} 秒，请认真阅读安全内容` };
    }

    // Verify optional quiz questions. Single/true-false: answers[i] is a number
    // compared with answerIndex. Multiple: answers[i] is an array of indices
    // compared as a set with answerIndices (legacy single answerIndex still works).
    const qs = Array.isArray(course.quizQuestions) ? course.quizQuestions : [];
    for (let i = 0; i < qs.length; i++) {
      const q = qs[i] || {};
      const type = q.type || 'single';
      if (type === 'multiple') {
        const want = Array.isArray(q.answerIndices) ? q.answerIndices.map(Number)
          : (q.answerIndex !== undefined && q.answerIndex !== null ? [Number(q.answerIndex)] : []);
        const got = Array.isArray(answers[i]) ? answers[i].map(Number) : [];
        const same = want.length > 0 && want.length === got.length && want.every((v) => got.includes(v));
        if (!same) {
          return { code: 400, message: `第 ${i + 1} 道安全小测题回答有误，请重新核对后再提交` };
        }
      } else if (Number(answers[i]) !== Number(q.answerIndex)) {
        return { code: 400, message: `第 ${i + 1} 道安全小测题回答有误，请重新核对后再提交` };
      }
    }

    const studyDate = todayStr();
    const exist = db.eduLogs.find((l) => l.userId === user._id && l.courseId === courseId && l.studyDate === studyDate);
    if (exist) return { code: 0, message: '今日已完成该项安全教育', data: { log: exist } };

    const rec = {
      _id: makeId(),
      userId: user._id,
      userName: user.name,
      phone: user.phone,
      department: user.department,
      teamName: user.teamName,
      jobType: user.jobType,
      siteId: site._id,
      siteName: site.siteName,
      courseId: course._id,
      courseTitle: course.title,
      studyDate,
      durationSeconds,
      quizPassed: true,
      lat: check.lat,
      lng: check.lng,
      distanceMeters: check.distanceMeters,
      inFence: check.inFence,
      completedAt: now,
    };
    db.eduLogs.unshift(rec);
    saveDb(db);
    return { code: 0, message: '班前安全教育学习完成', data: { log: rec } };
  }

  // ==================== Safety Briefing Sign (Gate + GPS + Landscape Signature) ====================
  if (action === 'signBriefing') {
    const briefingId = String(payload.briefingId || '');
    const siteId = String(payload.siteId || '');
    const signatureDataUrl = String(payload.signatureDataUrl || '');
    const photoDataUrl = String(payload.photoDataUrl || '');

    const briefing = db.briefings.find((b) => b._id === briefingId);
    if (!briefing) return { code: 404, message: '安全交底书不存在' };
    const site = db.sites.find((s) => s._id === siteId);
    if (!site) return { code: 404, message: '请选择所属项目点' };

    // 打卡门禁：必须先完成今日上班打卡，再进行安全交底签认
    // （顺序：上班打卡 → 班前安全教育 → 安全交底签认）
    if (!hasPunchedInToday(user._id)) {
      return { code: 403, message: '请先完成今日上班打卡，再进行安全交底签认' };
    }

    if (!signatureDataUrl || !signatureDataUrl.startsWith('data:image/')) {
      return { code: 400, message: '请先完成全屏横屏手写签名' };
    }

    const today = todayStr();
    // Gate check: require daily safety education first? (only the latest effective course)
    if (db.settings.requireEduBeforeBriefing !== false) {
      const reqCourses = effectiveCoursesFor(user, siteId);
      const doneIds = new Set(db.eduLogs.filter((l) => l.userId === user._id && l.studyDate === today).map((l) => l.courseId));
      const unfinished = reqCourses.filter((c) => !doneIds.has(c._id));
      if (unfinished.length > 0) {
        return { code: 403, message: `请先完成当日班前安全教育「${unfinished[0].title}」，再进行安全交底签认` };
      }
    }

    const check = checkFence(site, payload.lat, payload.lng, payload.coordType || 'gcj02');
    if (!check.valid) return { code: 400, message: check.reason };
    if (!check.inFence && !site.allowOutsideField) {
      return { code: 403, message: `${check.reason}，请在电子围栏范围内完成安全交底签认` };
    }
    if (site.requirePhoto && !photoDataUrl) {
      return { code: 400, message: '该项目点要求签认时现场拍照留痕' };
    }

    const exist = db.briefingSigns.find((s) => s.userId === user._id && s.briefingId === briefingId && s.signDate === today);
    if (exist) return { code: 409, message: '今日已签认该安全交底书，无需重复签认' };

    const voucherNo = `SAFE-${today.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const rec = {
      _id: makeId(),
      voucherNo,
      userId: user._id,
      userName: user.name,
      phone: user.phone,
      department: user.department,
      teamName: user.teamName,
      jobType: user.jobType,
      siteId: site._id,
      siteName: site.siteName,
      briefingId: briefing._id,
      briefingTitle: briefing.title,
      docSnapshot: briefing.contentBody,
      signDate: today,
      signatureDataUrl,
      photoDataUrl,
      lat: check.lat,
      lng: check.lng,
      distanceMeters: check.distanceMeters,
      inFence: check.inFence,
      signedAt: now,
    };
    db.briefingSigns.unshift(rec);
    logAudit(user.name, '交底签认', `签认「${briefing.title}」，凭证号 ${voucherNo}`);
    saveDb(db);
    return { code: 0, message: '安全交底签认成功', data: { signRecord: rec } };
  }

  // ==================== Attendance Confirmation Signing (mobile, all roles) ====================
  if (action === 'getMyPendingConfirmations') {
    const mine = [];
    for (const c of (db.attendanceConfirmations || [])) {
      if (c.status !== 'pending_sign' && c.status !== 'completed') continue;
      const row = (c.rows || []).find((r) => r.userId === user._id);
      if (!row) continue;
      mine.push({
        _id: c._id, teamName: c.teamName, departmentName: c.departmentName, yearMonth: c.yearMonth,
        status: c.status, pushedAt: c.pushedAt, signed: !!row.signature, signedAt: row.signedAt || null,
        myRow: { marks: row.marks, stats: row.stats, signature: row.signature || null },
      });
    }
    return { code: 0, data: { confirmations: mine } };
  }

  if (action === 'signAttendanceConfirmation') {
    const c = (db.attendanceConfirmations || []).find((x) => x._id === String(payload.confirmationId || ''));
    if (!c) return { code: 404, message: '签到表确认不存在' };
    if (c.status !== 'pending_sign') return { code: 400, message: '该确认表当前不可签字' };
    const row = (c.rows || []).find((r) => r.userId === user._id);
    if (!row) return { code: 403, message: '你不在该确认表的人员名单中，只能签署自己的考勤行' };
    const sig = String(payload.signatureDataUrl || '');
    if (!sig.startsWith('data:image/')) return { code: 400, message: '请先完成手写签名' };
    row.signature = sig;
    row.signedAt = now;
    if (c.rows.every((r) => r.signature)) c.status = 'completed';
    logAudit(user.name, '签到表确认', `签署 ${c.teamName} ${c.yearMonth} 考勤确认`);
    saveDb(db);
    return { code: 0, message: '签字确认成功', data: { signed: true, status: c.status } };
  }

  // ==================== Admin / Dept-Team Manager APIs ====================
  if (user.role !== 'admin' && user.role !== 'manager') {
    return { code: 403, message: '无管理后台操作权限' };
  }

  if (action === 'getDashboardStats') {
    const date = String(payload.date || todayStr());
    const siteId = String(payload.siteId || '');
    const activeWorkers = db.users.filter((u) => {
      if (u.status !== 'active' || u.role === 'admin') return false;
      if (!canManageUserScope(user, u)) return false;
      if (siteId && !(u.siteIds || []).includes(siteId)) return false;
      return true;
    });
    const workerIds = new Set(activeWorkers.map((w) => w._id));
    const dayPunches = db.attendance.filter((a) => a.workDate === date && workerIds.has(a.userId) && (!siteId || a.siteId === siteId));
    const punchedUsers = new Set(dayPunches.filter((a) => a.punchType === 'in').map((a) => a.userId));
    const dayEdu = db.eduLogs.filter((l) => l.studyDate === date && workerIds.has(l.userId) && (!siteId || l.siteId === siteId));
    const eduUsers = new Set(dayEdu.map((l) => l.userId));
    const daySigns = db.briefingSigns.filter((s) => s.signDate === date && workerIds.has(s.userId) && (!siteId || s.siteId === siteId));
    const signedUsers = new Set(daySigns.map((s) => s.userId));

    const total = activeWorkers.length;
    const pendingOutside = db.attendance.filter((a) => a.approvalStatus === 'pending' && workerIds.has(a.userId)).length;

    const dashPage = Math.max(1, Number(payload.page) || 1);
    const dashPageSize = Math.min(200, Math.max(1, Number(payload.pageSize) || 20));
    const pageWorkers = activeWorkers.slice((dashPage - 1) * dashPageSize, dashPage * dashPageSize);
    const checklist = pageWorkers.map((w) => ({
      _id: w._id,
      name: w.name,
      phone: w.phone,
      department: w.department,
      teamName: w.teamName,
      jobType: w.jobType,
      punchedIn: punchedUsers.has(w._id),
      eduDone: eduUsers.has(w._id),
      briefingSigned: signedUsers.has(w._id),
    }));

    return {
      code: 0,
      data: {
        date,
        kpi: {
          totalWorkers: total,
          punchedCount: punchedUsers.size,
          eduCount: eduUsers.size,
          signedCount: signedUsers.size,
          pendingOutside,
        },
        checklist,
        total,
        page: dashPage,
        pageSize: dashPageSize,
        recentLogs: db.auditLogs.slice(0, 12),
      },
    };
  }

  // ---- Attendance Query & Approval ----
  if (action === 'queryAttendance') {
    const startDate = String(payload.startDate || '').trim();
    const endDate = String(payload.endDate || '').trim();
    const siteId = String(payload.siteId || '').trim();
    const status = String(payload.status || 'all').trim();
    const keyword = String(payload.keyword || '').trim().toLowerCase();

    const list = db.attendance.filter((a) => {
      if (user.role === 'manager' && !canManageUserScope(user, a)) return false;
      if (siteId && a.siteId !== siteId) return false;
      if (status !== 'all' && a.status !== status) return false;
      if (startDate && a.workDate < startDate) return false;
      if (endDate && a.workDate > endDate) return false;
      if (keyword && !a.userName.toLowerCase().includes(keyword) && !a.phone.includes(keyword)) return false;
      return true;
    });
    const markedAtt = markEffectivePunches(list, db.attendance);
    const attPage = Math.max(1, Number(payload.page) || 1);
    const attPageSize = payload.pageSize === 0 ? 0 : Math.min(200, Math.max(1, Number(payload.pageSize) || 50));
    const attTotal = markedAtt.length;
    const attRows = attPageSize === 0 ? markedAtt : markedAtt.slice((attPage - 1) * attPageSize, attPage * attPageSize);
    return { code: 0, data: { records: attRows, total: attTotal, page: attPage, pageSize: attPageSize === 0 ? attTotal : attPageSize } };
  }

  if (action === 'approveAttendance') {
    const rec = db.attendance.find((a) => a._id === String(payload.recordId || ''));
    if (!rec) return { code: 404, message: '考勤记录不存在' };
    rec.approvalStatus = payload.approve ? 'approved' : 'rejected';
    logAudit(user.name, '外勤审批', `${payload.approve ? '通过' : '驳回'} ${rec.userName} (${rec.workDate}) 外勤打卡`);
    saveDb(db);
    return { code: 0, message: '审批状态已更新' };
  }

  // ---- Attendance Board (2026-12-10) ----
  if (action === 'getAttendanceBoard') {
    const teamId = String(payload.teamId || '');
    const ym = String(payload.yearMonth || todayStr().slice(0, 7));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return { code: 400, message: '月份格式不正确' };
    const team = findTeam(teamId);
    if (!team) return { code: 404, message: '班组不存在' };
    const dept = findDept(team.departmentId);
    if (user.role !== 'admin' && !canManageUserScope(user, { teamId: team._id, departmentId: team.departmentId })) {
      return { code: 403, message: '仅可查看本部门/班组的考勤看板' };
    }
    const [yy, mm] = ym.split('-').map(Number);
    const daysInMonth = new Date(yy, mm, 0).getDate();
    const today = todayStr();
    // Read-only board: derived marks only (no manual overrides since 2026-12-10).
    const rows = buildBoardRowsFor(team, ym).map((r) => ({
      _id: r.userId, name: r.name, phone: r.phone, marks: r.marks, derived: { ...r.marks }, stats: r.stats,
    }));
    return { code: 0, data: { team: { _id: team._id, name: team.name }, department: dept ? dept.name : '', yearMonth: ym, daysInMonth, today, employees: rows } };
  }

  if (action === 'saveAttendanceMarks') {
    // The board is read-only since 2026-12-10; edits happen in the confirmation sheet.
    return { code: 400, message: '考勤看板已改为只读，请使用“签到表确认”功能进行修改和签字确认' };
  }

  // ---- Attendance confirmation sheets （签到表确认） (2026-12-10) ----
  // Each confirmation is a SNAPSHOT copy of the board's derived marks for a team/month.
  // Editing the copy never changes the board; later punch changes never change an
  // existing confirmation. Status: draft (editable) -> pending_sign (pushed) -> completed.
  if (action === 'createAttendanceConfirmation') {
    const teamId = String(payload.teamId || '');
    const ym = String(payload.yearMonth || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return { code: 400, message: '月份格式不正确' };
    const team = findTeam(teamId);
    if (!team) return { code: 404, message: '班组不存在' };
    if (user.role !== 'admin' && !canManageUserScope(user, { teamId: team._id, departmentId: team.departmentId })) {
      return { code: 403, message: '仅可为本部门/班组发起签到表确认' };
    }
    const dept = findDept(team.departmentId);
    const rows = buildBoardRowsFor(team, ym);
    if (!rows.length) return { code: 400, message: '该班组当月没有在职员工，无法发起确认' };
    // Keep the original snapshot per row so the admin can restore an edited mark.
    for (const row of rows) row.snapshot = { ...row.marks };
    if (!Array.isArray(db.attendanceConfirmations)) db.attendanceConfirmations = [];
    const doc = {
      _id: makeId(), teamId: team._id, teamName: team.name,
      departmentId: team.departmentId, departmentName: dept ? dept.name : '',
      yearMonth: ym, status: 'draft', createdAt: now, createdBy: user.name, pushedAt: null, rows,
    };
    db.attendanceConfirmations.unshift(doc);
    logAudit(user.name, '签到表确认', `为 ${team.name} ${ym} 发起签到表确认（${rows.length} 人）`);
    saveDb(db);
    return { code: 0, message: '签到表确认已创建，可在确认环节修改后推送签字', data: { confirmation: confirmSummary(doc) } };
  }

  if (action === 'listAttendanceConfirmations') {
    const list = (db.attendanceConfirmations || []).filter((c) => {
      if (user.role === 'admin') return true;
      return canManageUserScope(user, { teamId: c.teamId, departmentId: c.departmentId });
    });
    return { code: 0, data: { confirmations: list.map(confirmSummary) } };
  }

  if (action === 'getAttendanceConfirmation') {
    const c = (db.attendanceConfirmations || []).find((x) => x._id === String(payload.confirmationId || ''));
    if (!c) return { code: 404, message: '签到表确认不存在' };
    if (user.role !== 'admin' && !canManageUserScope(user, { teamId: c.teamId, departmentId: c.departmentId })) {
      return { code: 403, message: '仅可查看本部门/班组的签到表确认' };
    }
    return { code: 0, data: { confirmation: confirmPublic(c, true) } };
  }

  if (action === 'saveConfirmationMarks') {
    const c = (db.attendanceConfirmations || []).find((x) => x._id === String(payload.confirmationId || ''));
    if (!c) return { code: 404, message: '签到表确认不存在' };
    if (user.role !== 'admin' && !canManageUserScope(user, { teamId: c.teamId, departmentId: c.departmentId })) {
      return { code: 403, message: '仅可修改本部门/班组的签到表确认' };
    }
    if (c.status !== 'draft') return { code: 400, message: '仅可在草稿状态修改确认表（已推送的请重新发起一份）' };
    const list = Array.isArray(payload.marks) ? payload.marks : [];
    if (list.length > 5000) return { code: 400, message: '单次保存的修改过多' };
    const [yy, mm] = c.yearMonth.split('-').map(Number);
    const daysInMonth = new Date(yy, mm, 0).getDate();
    const touched = new Set();
    let changed = 0;
    for (const item of list) {
      const userId = String((item && item.userId) || '');
      const date = String((item && item.date) || '');
      const row = (c.rows || []).find((r) => r.userId === userId);
      if (!row) continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !date.startsWith(c.yearMonth) || Number(date.slice(8, 10)) > daysInMonth) continue;
      const mark = String((item && item.mark) || '');
      if (mark !== '' && !BOARD_MARKS.includes(mark)) continue;
      row.marks[date] = mark;
      touched.add(userId);
      changed++;
    }
    for (const row of (c.rows || [])) {
      if (touched.has(row.userId)) row.stats = boardStats(Object.values(row.marks));
    }
    if (changed) {
      logAudit(user.name, '签到表确认', `修改 ${c.teamName} ${c.yearMonth} 确认表：${changed} 处标注`);
      saveDb(db);
    }
    return { code: 0, message: `已保存 ${changed} 处修改`, data: { changed } };
  }

  if (action === 'pushAttendanceConfirmation') {
    const c = (db.attendanceConfirmations || []).find((x) => x._id === String(payload.confirmationId || ''));
    if (!c) return { code: 404, message: '签到表确认不存在' };
    if (user.role !== 'admin' && !canManageUserScope(user, { teamId: c.teamId, departmentId: c.departmentId })) {
      return { code: 403, message: '仅可推送本部门/班组的签到表确认' };
    }
    if (c.status !== 'draft') return { code: 400, message: '该确认表已推送，无需重复推送' };
    c.status = 'pending_sign';
    c.pushedAt = now;
    logAudit(user.name, '签到表确认', `推送 ${c.teamName} ${c.yearMonth} 签到表确认给 ${c.rows.length} 人签字`);
    saveDb(db);
    return { code: 0, message: `已推送给 ${c.rows.length} 人签字确认`, data: { confirmation: confirmSummary(c) } };
  }

  // ---- Courses CRUD (Dept/Team Managers can create/edit for their own dept/team) ----
  if (action === 'listCourses') {
    const list = db.courses.filter((c) => {
      if (user.role === 'admin') return true;
      if (!c.department && !c.teamName) return true; // 公司级公共课件可见
      return canManageUserScope(user, c);
    });
    return { code: 0, data: { courses: list } };
  }

  if (action === 'saveCourse') {
    const courseId = String(payload.courseId || '');
    const title = String(payload.title || '').trim();
    if (!title) return { code: 400, message: '课件标题不能为空' };
    if (Array.isArray(payload.quizQuestions) && payload.quizQuestions.length > 10) {
      return { code: 400, message: '随堂小测每次最多 10 道题' };
    }
    // Effective time: the date the course takes effect (stays effective until a newer
    // course supersedes it). Defaults to today when not given.
    const eff = String(payload.effectiveFrom || '').trim();
    const effectiveFrom = /^\d{4}-\d{2}-\d{2}$/.test(eff) ? eff : todayStr();

    // 部门/班组管理员新增的课件自动限定到本部门/班组；优先用 teamId 解析
    let courseTeamId = String(payload.teamId || '').trim();
    if (user.role === 'manager') courseTeamId = user.teamId || courseTeamId;
    const courseTeam = courseTeamId ? findTeam(courseTeamId) : null;
    const courseDept = courseTeam ? findDept(courseTeam.departmentId) : null;
    const department = courseTeam ? (courseDept ? courseDept.name : '') : (user.role === 'manager' ? user.department : String(payload.department || '').trim());
    const teamName = courseTeam ? courseTeam.name : (user.role === 'manager' ? user.teamName : String(payload.teamName || '').trim());
    const courseDeptId = courseTeam ? (courseDept ? courseDept._id : '') : String(payload.departmentId || '');

    const doc = {
      title,
      contentType: payload.videoUrl ? 'video' : 'article',
      contentBody: String(payload.contentBody || '').trim(),
      videoUrl: String(payload.videoUrl || '').trim(),
      minReadSeconds: Math.max(0, Number(payload.minReadSeconds) || 15),
      quizQuestions: normalizeQuizQuestions(payload.quizQuestions),
      effectiveFrom,
      targetDate: effectiveFrom,
      siteIds: Array.isArray(payload.siteIds) ? payload.siteIds : [],
      jobTypes: Array.isArray(payload.jobTypes) ? payload.jobTypes.filter(Boolean) : [],
      department,
      teamName,
      teamId: courseTeam ? courseTeam._id : '',
      departmentId: courseDeptId,
      updatedAt: now,
    };

    if (courseId) {
      const target = db.courses.find((c) => c._id === courseId);
      if (!target) return { code: 404, message: '课件不存在' };
      if (user.role === 'manager' && !canManageUserScope(user, target)) return { code: 403, message: '仅可编辑本部门/班组课件' };
      Object.assign(target, doc);
      logAudit(user.name, '安全教育', `更新课件「${title}」`);
    } else {
      db.courses.unshift({ _id: makeId(), ...doc, creatorName: user.name, createdAt: now });
      logAudit(user.name, '安全教育', `新增课件「${title}」`);
    }
    saveDb(db);
    return { code: 0, message: '安全教育课件已保存' };
  }

  if (action === 'deleteCourse') {
    const target = db.courses.find((c) => c._id === String(payload.courseId || ''));
    if (!target) return { code: 404, message: '课件不存在' };
    if (user.role === 'manager' && !canManageUserScope(user, target)) return { code: 403, message: '无权删除公共或其他部门课件' };
    db.courses = db.courses.filter((c) => c._id !== target._id);
    saveDb(db);
    return { code: 0, message: '课件已删除' };
  }

  if (action === 'queryEduLogs') {
    const date = String(payload.date || '').trim();
    const list = db.eduLogs.filter((l) => {
      if (user.role === 'manager' && !canManageUserScope(user, l)) return false;
      if (date && l.studyDate !== date) return false;
      return true;
    });
    return { code: 0, data: { logs: list } };
  }

  // ---- Briefings CRUD & Signs Query ----
  if (action === 'listBriefings') {
    const list = db.briefings.filter((b) => user.role === 'admin' || (!b.department && !b.teamName) || canManageUserScope(user, b));
    return { code: 0, data: { briefings: list } };
  }

  if (action === 'saveBriefing') {
    const briefingId = String(payload.briefingId || '');
    const title = String(payload.title || '').trim();
    if (!title) return { code: 400, message: '交底书标题不能为空' };
    let briefTeamId = String(payload.teamId || '').trim();
    if (user.role === 'manager') briefTeamId = user.teamId || briefTeamId;
    const briefTeam = briefTeamId ? findTeam(briefTeamId) : null;
    const briefDept = briefTeam ? findDept(briefTeam.departmentId) : null;
    const department = briefTeam ? (briefDept ? briefDept.name : '') : (user.role === 'manager' ? user.department : String(payload.department || '').trim());
    const teamName = briefTeam ? briefTeam.name : (user.role === 'manager' ? user.teamName : String(payload.teamName || '').trim());
    const briefDeptId = briefTeam ? (briefDept ? briefDept._id : '') : String(payload.departmentId || '');
    const doc = {
      title,
      contentBody: String(payload.contentBody || '').trim(),
      targetDate: String(payload.targetDate || todayStr()).trim(),
      siteIds: Array.isArray(payload.siteIds) ? payload.siteIds : [],
      department,
      teamName,
      teamId: briefTeam ? briefTeam._id : '',
      departmentId: briefDeptId,
      updatedAt: now,
    };
    if (briefingId) {
      const target = db.briefings.find((b) => b._id === briefingId);
      if (!target) return { code: 404, message: '交底书不存在' };
      Object.assign(target, doc);
      logAudit(user.name, '安全交底', `更新交底书「${title}」`);
    } else {
      db.briefings.unshift({ _id: makeId(), ...doc, creatorName: user.name, createdAt: now });
      logAudit(user.name, '安全交底', `发布交底书「${title}」`);
    }
    saveDb(db);
    return { code: 0, message: '安全交底书已保存' };
  }

  if (action === 'deleteBriefing') {
    db.briefings = db.briefings.filter((b) => b._id !== String(payload.briefingId || ''));
    saveDb(db);
    return { code: 0, message: '交底书已删除' };
  }

  if (action === 'queryBriefingSigns') {
    const date = String(payload.date || '').trim();
    const siteId = String(payload.siteId || '').trim();
    const briefingId = String(payload.briefingId || '').trim();
    const keyword = String(payload.keyword || '').trim().toLowerCase();
    const list = db.briefingSigns.filter((s) => {
      if (user.role === 'manager' && !canManageUserScope(user, s)) return false;
      if (date && s.signDate !== date) return false;
      if (siteId && s.siteId !== siteId) return false;
      if (briefingId && s.briefingId !== briefingId) return false;
      if (keyword && !s.userName.toLowerCase().includes(keyword) && !s.phone.includes(keyword) && !s.voucherNo.toLowerCase().includes(keyword)) return false;
      return true;
    });
    const signPage = Math.max(1, Number(payload.page) || 1);
    const signPageSize = payload.pageSize === 0 ? 0 : Math.min(200, Math.max(1, Number(payload.pageSize) || 50));
    const signTotal = list.length;
    const signRows = signPageSize === 0 ? list : list.slice((signPage - 1) * signPageSize, signPage * signPageSize);
    return { code: 0, data: { signs: signRows, total: signTotal, page: signPage, pageSize: signPageSize === 0 ? signTotal : signPageSize } };
  }

  // ---- Org Management (Admin only for writes; listOrg for admin + manager) ----
  if (action === 'listOrg') {
    const deptUserCounts = {}, teamUserCounts = {};
    for (const u of db.users) {
      const o = resolveUserOrg(u);
      if (o.teamId) teamUserCounts[o.teamId] = (teamUserCounts[o.teamId] || 0) + 1;
      if (o.departmentId) deptUserCounts[o.departmentId] = (deptUserCounts[o.departmentId] || 0) + 1;
    }
    return { code: 0, data: { departments: db.departments || [], teams: db.teams || [], deptUserCounts, teamUserCounts } };
  }

  if (action === 'saveDepartment') {
    if (user.role !== 'admin') return { code: 403, message: '仅超级管理员可管理部门/中心' };
    const departmentId = String(payload.departmentId || '');
    const name = String(payload.name || '').trim();
    if (!name) return { code: 400, message: '部门/中心名称不能为空' };
    if (db.departments.some((d) => d.name === name && d._id !== departmentId)) return { code: 409, message: '该部门/中心名称已存在' };
    if (departmentId) {
      const d = findDept(departmentId);
      if (!d) return { code: 404, message: '部门不存在' };
      d.name = name;
      for (const t of db.teams.filter((x) => x.departmentId === d._id)) {
        for (const u of db.users.filter((x) => x.teamId === t._id)) u.department = name;
      }
      logAudit(user.name, '组织管理', `重命名部门/中心「${name}」`);
    } else {
      db.departments.push({ _id: makeId(), name, createdAt: now });
      logAudit(user.name, '组织管理', `新增部门/中心「${name}」`);
    }
    saveDb(db);
    return { code: 0, message: '部门/中心已保存' };
  }

  if (action === 'deleteDepartment') {
    if (user.role !== 'admin') return { code: 403, message: '仅超级管理员可管理部门/中心' };
    const d = findDept(payload.departmentId);
    if (!d) return { code: 404, message: '部门不存在' };
    if (db.teams.some((t) => t.departmentId === d._id)) return { code: 400, message: '该部门/中心下还有班组，请先删除或转移班组' };
    if (db.users.some((u) => !u.teamId && (u.department || '') === d.name)) return { code: 400, message: '该部门/中心下还有未归属班组的员工，请先转移' };
    db.departments = db.departments.filter((x) => x._id !== d._id);
    saveDb(db);
    return { code: 0, message: '部门/中心已删除' };
  }

  if (action === 'saveTeam') {
    if (user.role !== 'admin') return { code: 403, message: '仅超级管理员可管理班组' };
    const teamId = String(payload.teamId || '');
    const name = String(payload.name || '').trim();
    const departmentId = String(payload.departmentId || '');
    if (!name) return { code: 400, message: '班组名称不能为空' };
    const d = findDept(departmentId);
    if (!d) return { code: 404, message: '所属部门/中心不存在' };
    if (db.teams.some((t) => t.departmentId === d._id && t.name === name && t._id !== teamId)) return { code: 409, message: '该部门/中心下已有同名班组' };
    if (teamId) {
      const t = findTeam(teamId);
      if (!t) return { code: 404, message: '班组不存在' };
      t.name = name; t.departmentId = d._id;
      for (const u of db.users.filter((x) => x.teamId === t._id)) { u.teamName = name; u.department = d.name; }
      logAudit(user.name, '组织管理', `重命名班组「${name}」`);
    } else {
      db.teams.push({ _id: makeId(), name, departmentId: d._id, createdAt: now });
      logAudit(user.name, '组织管理', `新增班组「${name}」`);
    }
    saveDb(db);
    return { code: 0, message: '班组已保存' };
  }

  if (action === 'deleteTeam') {
    if (user.role !== 'admin') return { code: 403, message: '仅超级管理员可管理班组' };
    const t = findTeam(payload.teamId);
    if (!t) return { code: 404, message: '班组不存在' };
    if (db.users.some((u) => u.teamId === t._id)) return { code: 400, message: '该班组下还有员工，请先转移员工' };
    if (db.courses.some((c) => c.teamId === t._id) || db.briefings.some((b) => b.teamId === t._id)) return { code: 400, message: '该班组还有定向的课件或交底书，请先解除定向' };
    db.teams = db.teams.filter((x) => x._id !== t._id);
    saveDb(db);
    return { code: 0, message: '班组已删除' };
  }

  // ---- Users Management (Admin & Manager) ----
  if (action === 'listUsers') {
    const page = Math.max(1, Number(payload.page) || 1);
    const pageSize = payload.pageSize === 0 ? 0 : Math.min(200, Math.max(1, Number(payload.pageSize) || 20));
    const keyword = String(payload.keyword || '').trim().toLowerCase();
    const departmentId = String(payload.departmentId || '');
    const teamId = String(payload.teamId || '');
    const roleF = String(payload.role || '');
    const statusF = String(payload.status || '');
    let list = db.users.filter((u) => user.role === 'admin' || canManageUserScope(user, u));
    if (keyword) {
      list = list.filter((u) => (u.name || '').toLowerCase().includes(keyword) || (u.username || '').toLowerCase().includes(keyword) || (u.phone || '').includes(keyword));
    }
    if (departmentId || teamId) {
      list = list.filter((u) => {
        const o = resolveUserOrg(u);
        if (teamId && o.teamId !== teamId) return false;
        if (departmentId && o.departmentId !== departmentId) return false;
        return true;
      });
    }
    if (roleF) list = list.filter((u) => u.role === roleF);
    if (statusF) list = list.filter((u) => u.status === statusF);
    const total = list.length;
    const rows = pageSize === 0 ? list : list.slice((page - 1) * pageSize, page * pageSize);
    return { code: 0, data: { users: rows.map(publicUser), total, page, pageSize: pageSize === 0 ? total : pageSize } };
  }

  if (action === 'importUsers') {
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    if (!rows.length) return { code: 400, message: '没有可导入的数据' };
    if (rows.length > 2000) return { code: 400, message: '单次导入最多 2000 行' };
    const isAdmin = user.role === 'admin';
    let created = 0, deptsCreated = 0, teamsCreated = 0;
    const skipped = [];
    const findDeptByName = (n) => db.departments.find((d) => d.name === String(n || '').trim());
    const findTeamByName = (deptId, n) => db.teams.find((t) => t.departmentId === deptId && t.name === String(n || '').trim());
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      const rowNo = i + 2;
      const name = String(r.name || r['姓名'] || '').trim();
      const username = String(r.username || r['登录账号'] || '').trim();
      const phone = String(r.phone || r['手机号'] || '').trim().replace(/\s+/g, '');
      const roleRaw = String(r.role || r['角色'] || '').trim();
      const deptName = String(r.department || r['部门'] || '').trim();
      const teamName = String(r.teamName || r['班组'] || '').trim();
      const jobType = String(r.jobType || r['工种'] || '').trim();
      const statusRaw = String(r.status || r['状态'] || '').trim();
      const pwd = String(r.password || r['密码'] || '');
      const siteNames = String(r.sites || r['所属项目点'] || '').trim();
      if (!name || !username || !phone) { skipped.push({ row: rowNo, reason: '姓名、登录账号、手机号为必填项' }); continue; }
      if (!/^1\d{10}$/.test(phone)) { skipped.push({ row: rowNo, reason: '手机号格式不正确（须为11位数字）' }); continue; }
      if (db.users.some((u) => u.username === username || u.phone === phone)) { skipped.push({ row: rowNo, reason: '登录账号或手机号已存在' }); continue; }
      const roleMap = { worker: 'worker', manager: 'manager', admin: 'admin', '普通员工': 'worker', '部门/班组管理员': 'manager', '部门管理员': 'manager', '超级管理员': 'admin' };
      if (roleRaw && !roleMap[roleRaw]) { skipped.push({ row: rowNo, reason: '角色值不正确：' + roleRaw }); continue; }
      let role = roleMap[roleRaw] || 'worker';
      if (!isAdmin) role = 'worker';
      let teamId = '';
      if (deptName || teamName) {
        let dept = findDeptByName(deptName);
        if (!dept) {
          if (!isAdmin) { skipped.push({ row: rowNo, reason: '无权新建部门，请使用已有部门' }); continue; }
          if (!deptName) { skipped.push({ row: rowNo, reason: '班组须有所属部门' }); continue; }
          dept = { _id: makeId(), name: deptName, createdAt: now };
          db.departments.push(dept); deptsCreated++;
        }
        if (!isAdmin) {
          const myOrg = resolveUserOrg(user);
          if (myOrg.departmentId && dept._id !== myOrg.departmentId) { skipped.push({ row: rowNo, reason: '只能导入本部门员工' }); continue; }
        }
        let team = teamName ? findTeamByName(dept._id, teamName) : null;
        if (teamName && !team) {
          if (!isAdmin) { skipped.push({ row: rowNo, reason: '无权新建班组，请使用已有班组' }); continue; }
          team = { _id: makeId(), name: teamName, departmentId: dept._id, createdAt: now };
          db.teams.push(team); teamsCreated++;
        }
        if (!isAdmin && team) {
          const myOrg = resolveUserOrg(user);
          if (myOrg.teamId && team._id !== myOrg.teamId) { skipped.push({ row: rowNo, reason: '只能导入本班组员工' }); continue; }
        }
        teamId = team ? team._id : '';
      } else if (!isAdmin) {
        teamId = user.teamId || '';
      }
      let siteIds = [];
      if (siteNames) {
        const names = siteNames.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
        siteIds = db.sites.filter((s) => names.includes(s.siteName)).map((s) => s._id);
        if (!siteIds.length) { skipped.push({ row: rowNo, reason: '所属项目点不存在：' + siteNames }); continue; }
      } else {
        siteIds = db.sites.map((s) => s._id);
      }
      if (pwd && pwd.length < 6) { skipped.push({ row: rowNo, reason: '密码少于 6 位' }); continue; }
      const salt = makeSalt();
      const t = teamId ? findTeam(teamId) : null;
      const d = t ? findDept(t.departmentId) : (deptName ? findDeptByName(deptName) : null);
      db.users.push({
        _id: makeId(), username, phone, name,
        passwordHash: hashPassword(pwd || 'Demo@2026', salt), salt,
        role, department: d ? d.name : (deptName || ''), teamName: t ? t.name : (teamName || ''), teamId,
        jobType, siteIds, status: (statusRaw === '禁用' || statusRaw === 'disabled') ? 'disabled' : 'active',
        createdAt: now,
      });
      created++;
    }
    if (created) logAudit(user.name, '账号管理', '批量导入员工账号：新建 ' + created + ' 个，跳过 ' + skipped.length + ' 行');
    saveDb(db);
    return { code: 0, message: '导入完成：新建 ' + created + ' 个，跳过 ' + skipped.length + ' 行', data: { created, skipped, departmentsCreated: deptsCreated, teamsCreated: teamsCreated } };
  }

  if (action === 'saveUser') {
    const userId = String(payload.userId || '');
    const username = String(payload.username || '').trim();
    const phone = String(payload.phone || '').trim();
    const name = String(payload.name || '').trim();
    if (!username || !phone || !name) return { code: 400, message: '账号、手机号、姓名为必填项' };

    const role = user.role === 'admin' && ['admin', 'manager', 'worker'].includes(payload.role) ? payload.role : 'worker';
    // Org: prefer teamId; resolve department/teamName from it. Manager is forced to own team.
    let saveTeamId = String(payload.teamId || '').trim();
    if (user.role === 'manager') saveTeamId = user.teamId || saveTeamId;
    const saveTeam = saveTeamId ? findTeam(saveTeamId) : null;
    const saveDept = saveTeam ? findDept(saveTeam.departmentId) : null;
    const department = saveTeam ? (saveDept ? saveDept.name : '') : (user.role === 'manager' ? user.department : String(payload.department || '').trim());
    const teamName = saveTeam ? saveTeam.name : (user.role === 'manager' ? user.teamName : String(payload.teamName || '').trim());
    const teamId = saveTeam ? saveTeam._id : '';

    if (userId) {
      const target = db.users.find((u) => u._id === userId);
      if (!target) return { code: 404, message: '用户不存在' };
      if (user.role === 'manager' && !canManageUserScope(user, target)) return { code: 403, message: '仅可编辑本部门/班组账号' };
      Object.assign(target, {
        name, phone, role, department, teamName, teamId,
        jobType: String(payload.jobType || '').trim(),
        siteIds: Array.isArray(payload.siteIds) ? payload.siteIds : [],
        status: payload.status === 'disabled' ? 'disabled' : 'active',
        updatedAt: now,
      });
      if (payload.password && String(payload.password).length >= 6) {
        const salt = makeSalt();
        target.salt = salt;
        target.passwordHash = hashPassword(String(payload.password), salt);
      }
      saveDb(db);
      return { code: 0, message: '员工信息已更新' };
    }

    if (db.users.some((u) => u.username === username || u.phone === phone)) {
      return { code: 409, message: '账号或手机号已存在' };
    }
    const pwd = String(payload.password || 'Demo@2026');
    const salt = makeSalt();
    db.users.push({
      _id: makeId(), username, phone, name, passwordHash: hashPassword(pwd, salt), salt, role,
      department, teamName, teamId, jobType: String(payload.jobType || '').trim(),
      siteIds: Array.isArray(payload.siteIds) ? payload.siteIds : [], status: 'active', createdAt: now,
    });
    logAudit(user.name, '账号管理', `新建账号 ${name}(${username}/${phone})`);
    saveDb(db);
    return { code: 0, message: '员工账号创建成功' };
  }

  if (action === 'deleteUser') {
    if (user.role !== 'admin') return { code: 403, message: '仅超级管理员可删除账号' };
    const uid = String(payload.userId || '');
    if (uid === user._id) return { code: 400, message: '不能删除自己' };
    db.users = db.users.filter((u) => u._id !== uid);
    saveDb(db);
    return { code: 0, message: '账号已删除' };
  }

  // ---- System & SMS Settings (Admin Only) ----
  if (action === 'getSettings') {
    const s = db.settings.sms || {};
    return {
      code: 0,
      data: {
        requireEduBeforeBriefing: db.settings.requireEduBeforeBriefing !== false,
        sms: {
          mode: s.mode || 'mock',
          mockCode: s.mockCode || '123456',
          expireMinutes: Number(s.expireMinutes) || 5,
          secretId: s.secretId || '',
          secretKeyMasked: maskSecret(s.secretKey || ''),
          hasSecretKey: Boolean(s.secretKey),
          sdkAppId: s.sdkAppId || '',
          signName: s.signName || '',
          loginTemplateId: s.loginTemplateId || '',
        },
      },
    };
  }

  if (action === 'saveSettings') {
    if (user.role !== 'admin') return { code: 403, message: '仅超级管理员可修改系统配置' };
    if (payload.requireEduBeforeBriefing !== undefined) {
      db.settings.requireEduBeforeBriefing = Boolean(payload.requireEduBeforeBriefing);
    }
    if (payload.sms && typeof payload.sms === 'object') {
      const cur = db.settings.sms || {};
      const s = payload.sms;
      db.settings.sms = {
        mode: ['mock', 'tencent', 'aliyun'].includes(s.mode) ? s.mode : 'mock',
        mockCode: String(s.mockCode || '123456').trim() || '123456',
        expireMinutes: Math.max(1, Math.min(30, Number(s.expireMinutes) || 5)),
        secretId: String(s.secretId || '').trim(),
        secretKey: s.secretKey && !String(s.secretKey).includes('****') ? String(s.secretKey).trim() : (cur.secretKey || ''),
        sdkAppId: String(s.sdkAppId || '').trim(),
        signName: String(s.signName || '').trim(),
        loginTemplateId: String(s.loginTemplateId || '').trim(),
      };
    }
    logAudit(user.name, '系统配置', `更新门禁开关与短信配置（模式：${db.settings.sms.mode}）`);
    saveDb(db);
    return { code: 0, message: '配置已保存并立即生效' };
  }

  if (action === 'testSms') {
    if (user.role !== 'admin') return { code: 403, message: '无权限' };
    const phone = String(payload.phone || '').trim();
    if (!phone) return { code: 400, message: '请输入测试手机号' };
    const cfg = db.settings.sms || {};
    const code = smsProvider.isMockConfig(cfg) ? (cfg.mockCode || '123456') : String(Math.floor(100000 + Math.random() * 900000));
    const res = await smsProvider.sendSmsWithConfig(cfg, phone, code, 'login');
    return { code: 0, message: res.message, data: res };
  }

  if (action === 'listAuditLogs') {
    return { code: 0, data: { logs: db.auditLogs.slice(0, 100) } };
  }

  return { code: 400, message: `未知操作: ${action}` };
}

// ==================== HTTP Server ====================
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (urlPath === '/api') {
    // Optional CORS for a cross-origin direct-upload channel: if your reverse
    // proxy/CDN cannot carry large signature uploads, the mobile page may post
    // them to a direct origin (see DIRECT_API_URL in web-mobile/mobile.js).
    // Set CORS_ORIGIN to the page origin, e.g. CORS_ORIGIN=https://example.com
    // The auth token travels in the JSON body, not a cookie.
    if (CORS_ORIGIN) {
      res.setHeader('Access-Control-Allow-Origin', CORS_ORIGIN);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 25 * 1024 * 1024) req.destroy();
    });
    req.on('end', async () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        const result = await handleAction(payload);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ code: 400, message: e.message || '请求错误' }));
      }
    });
    return;
  }

  let rootDir = ADMIN_DIR;
  let rel = urlPath;
  if (urlPath === '/mobile' || urlPath.startsWith('/mobile/')) {
    rootDir = MOBILE_DIR;
    rel = urlPath.replace(/^\/mobile/, '') || '/index.html';
    if (rel === '/') rel = '/index.html';
  } else if (rel === '/' || rel === '') {
    rel = '/index.html';
  }

  const filePath = path.normalize(path.join(rootDir, rel));
  if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`[safety-attendance] Running at http://${HOST}:${PORT}`);
  console.log(`  PC 管理后台: http://localhost:${PORT}/`);
  console.log(`  手机 Web 端: http://localhost:${PORT}/mobile/  (GPS 定位需 HTTPS 访问)`);
});
