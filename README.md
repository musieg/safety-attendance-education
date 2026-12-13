# 安全考勤与安全教育系统 / Safety Attendance & Safety Education System

企业考勤打卡、GPS 电子围栏、每日安全教育与安全交底签认的一体化系统：PC 管理后台 + 手机 H5 员工端，Node.js 零外部依赖（无需 `npm install`），数据以 JSON 文件原子落盘。

An all-in-one system for employee attendance, GPS geofencing, daily safety education and safety-briefing sign-off: a PC admin console plus a mobile H5 client, built on zero-dependency Node.js (no `npm install` needed), with JSON-file persistence written atomically.

## 功能 / Features

- **考勤打卡 / Attendance**：上班/下班打卡、GPS 电子围栏校验（WGS-84 自动转 GCJ-02、圆形围栏与多边形围栏）、可选强制现场拍照、围栏外外勤异常提交与审批、迟到/早退判定。
- **流程门禁 / Workflow gate**：打卡 → 每日安全教育 → 安全交底签认，未打卡不能学习/签认（服务端强制）；可配置是否要求先完成安全教育再签认交底。未发布新课件/交底时沿用最近一份。
- **每日安全教育 / Daily safety education**：图文/视频课件、阅读时长倒计时、随堂小测、按项目点+工种+部门/班组定向下发、部门/班组管理员分权维护。
- **安全交底签认 / Briefing sign-off**：每日交底发布、员工手写签名签认（签名板为 CSS 旋转横屏，兼容微信内置浏览器）、单人确认单与班组多人汇总签字表 PDF 导出（A4，打印隔离）。
- **考勤看板与签到表确认 / Attendance board & confirmation sheets**：月度考勤看板、按班组生成签到表确认快照、员工手机端核对并签字确认、Excel 导出。
- **组织与账号 / Org & accounts**：部门/班组三级组织、管理员统一建号（禁止自行注册）、批量导入/导出、角色分级（管理员/部门班组管理员/员工）。
- **登录与短信 / Login & SMS**：账号密码（图形验证码）与手机验证码双模式；短信通道可插拔（默认 mock 测试模式，含腾讯云/阿里云适配骨架，见下）。
- **项目点与围栏地图 / Sites & fence map**：地图可视化圈定围栏（圆形半径拖动、多边形顶点绘制；地图瓦片与 Leaflet 经 CDN 加载，离线环境请自行替换）。

## 技术栈 / Tech Stack

- Node.js ≥ 18（仅标准库：`http` / `fs` / `crypto`），零 npm 依赖。
- 前端原生 HTML/CSS/JS；Excel 导出使用随仓库提供的 `web-admin/vendor/xlsx.full.min.js`（SheetJS 社区版）。
- 数据存储：`data/db.json`（首次启动自动生成，含示例种子数据）。

## 快速开始 / Quick Start

```bash
# 需要 Node.js 18+
npm start
# 或 / or
node server/server.js
```

默认端口 `3100`，启动后访问：

- PC 管理后台 / Admin console: <http://localhost:3100/>
- 手机 H5 员工端 / Mobile client: <http://localhost:3100/mobile/>

> 手机 GPS 定位要求 **HTTPS**（localhost 除外）。生产部署请在前面加一层 HTTPS 反向代理（如 Nginx/Caddy），并将 `/` 与 `/mobile/` 转发到本服务。

### 示例账号 / Demo Accounts

首次启动自动创建以下示例账号（手机号为虚构示例号，组织与项目点均为示例数据，坐标为北京附近示例坐标）：

| 角色 / Role | 用户名 / Username | 手机号 / Phone | 密码 / Password |
| --- | --- | --- | --- |
| 管理员 / Admin | `admin` | `13800000000` | `Demo@2026` |
| 班组管理员 / Manager | `mgr01` | `13800000001` | `Demo@2026` |
| 员工 / Worker | `worker01` | `13900000001` | `Demo@2026` |
| 员工 / Worker | `worker02` | `13900000002` | `Demo@2026` |

> ⚠️ **上线前务必修改全部示例账号密码**（或删除示例账号），并把示例项目点的坐标/围栏改成真实地点。新建/导入账号未填密码时默认密码同为 `Demo@2026`，请提醒员工首次登录后修改。
>
> ⚠️ **Change all demo passwords before production use** (or delete the demo accounts), and replace the example site coordinates/fences with real locations.

短信默认 mock 测试模式：验证码固定为后台配置的模拟验证码（默认 `123456`），不发送真实短信。

## 配置 / Configuration

环境变量 / Environment variables：

| 变量 / Variable | 默认 / Default | 说明 / Description |
| --- | --- | --- |
| `PORT` | `3100` | 监听端口 / Listen port |
| `HOST` | `0.0.0.0` | 监听地址 / Listen address |
| `DATA_DIR` | `./data` | 数据目录（`db.json` 所在处）/ Data directory |
| `CORS_ORIGIN` | （空） | 可选直连上传通道的跨域来源，如 `https://example.com`；同源部署留空 / CORS origin for the optional direct-upload channel; leave empty for same-origin |
| `DEFAULT_LAT` / `DEFAULT_LNG` | `39.9042` / `116.4074` | 新建项目点与地图默认中心（示例：北京）/ Default map/site center (example: Beijing) |
| `SMS_MODE` | `mock` | `mock` / `tencent` / `aliyun` |
| `SMS_SECRET_ID` | （空） | 短信厂商 SecretId / AccessKeyId |
| `SMS_SECRET_KEY` | （空） | 短信厂商 SecretKey / AccessKeySecret |
| `SMS_SDK_APP_ID` | （空） | 腾讯云 SdkAppId |
| `SMS_SIGN_NAME` | （空） | 短信签名 / SMS sign name |
| `SMS_LOGIN_TEMPLATE_ID` | （空） | 登录验证码模板 ID / Login template ID |

说明 / Notes：

- 短信配置也可在管理后台「短信接口配置」页面维护（保存到 `data/db.json`，请勿把该文件提交到任何仓库——`.gitignore` 已排除 `data/`）。`SMS_*` 环境变量仅在首次生成 `db.json` 时作为初始值写入。
  SMS settings can also be managed in the admin console (stored in `data/db.json` — never commit that file; `data/` is git-ignored). `SMS_*` env vars only seed the initial `db.json`.
- `tencent` / `aliyun` 模式目前为**适配骨架**：校验参数完整性并记录日志，尚未真正调用厂商 API。接入真实发送时，请在 `server/smsProvider.js` 中补上对应云厂商 SDK/API 调用。
  The `tencent` / `aliyun` modes are currently **adapter stubs**: they validate configuration and log, but do not yet call the provider API. Implement the provider SDK/API call in `server/smsProvider.js` for real delivery.
- **直连上传（可选）/ Direct upload (optional)**：签名图片 dataURL 较大（约 1.4MB）。若你的反向代理/CDN 无法承载大请求体，可让手机端把签名提交到直连源站：在 `web-mobile/mobile.js` 中把 `DIRECT_API_URL` 改为如 `https://direct.example.com/api`，并以 `CORS_ORIGIN=https://example.com`（手机页面所在源）启动服务。默认同源相对路径，无需配置。
  Signature dataURLs are large (~1.4MB). If your reverse proxy/CDN cannot carry them, point `DIRECT_API_URL` in `web-mobile/mobile.js` at a direct origin (e.g. `https://direct.example.com/api`) and start the server with `CORS_ORIGIN` set to the page origin. The default is same-origin and needs no configuration.

## 目录结构 / Project Layout

```
server/       Node.js 后端（server.js 主服务、geo.js 坐标转换与围栏、smsProvider.js 短信适配）
web-admin/    PC 管理后台（vendor/xlsx.full.min.js 为 SheetJS 社区版）
web-mobile/   手机 H5 员工端
data/         运行时数据（db.json，首次启动生成；已被 .gitignore 排除）
```

## 截图 / Screenshots

<!-- TODO: add screenshots of the admin console and mobile client here. -->
（待补充 / To be added）

## 许可 / License

[MIT](LICENSE) © Yan
