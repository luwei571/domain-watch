# Domain Watch

域名可注册与到期监控工具，基于 **GitHub Pages + GitHub Actions + GitHub Issues** 运行：全公开单仓库，**零常驻服务器、零 Cloudflare 资源、零 npm 依赖**。

- 演示 / 管理台：<https://luwei571.github.io/domain-watch/>
- 仓库：<https://github.com/luwei571/domain-watch>

> 公开仓库意味着 `data/state.json`、监控域名列表和告警 Issue 都是公开的，请勿添加敏感域名。

## 它做什么

- 定时巡检监控列表中的域名（默认约每 30 分钟，GitHub Actions cron 可能延迟）。
- **RDAP 优先**：RDAP 返回 404 后先复核一次 RDAP，再查询 WHOIS；只有 RDAP 与 WHOIS 都确认可注册，才标记“可注册”并通知。
- 结果冲突、WHOIS 失败或缺少复核源时一律标记“待确认”，不发送可注册提醒。
- 已注册域名在到期前 **30 / 14 / 7 / 1 天** 各提醒一次；同一到期日不重复，续费或到期日变化后重新计算。
- 通知方式：自动创建 **GitHub Issue**（标签 `alert` + `available`/`expiry`，分配给你），由 GitHub 按你的通知设置发送邮件。
- GitHub Pages 提供只读静态控制台：搜索、筛选、排序、展开详情、查看单域名历史、导出 CSV。

## 完全通过 GitHub Issue 操作

打开管理台点击按钮，或直接进入仓库的 Issues → New issue：

| 操作 | Issue 模板 | 说明 |
| --- | --- | --- |
| 添加域名 | 添加监控域名 | 填域名列表；可选是否立即检查 |
| 立即检查全部 | 域名监控命令 | 检查当前全部启用域名（受单轮上限限制） |
| 立即检查指定域名 | 域名监控命令 | 填已监控域名 |
| 移除域名 | 域名监控命令 | 从列表删除并记录历史 |
| 暂停 / 恢复监控 | 域名监控命令 | 暂停后跳过定时检查 |
| 试查域名（不加入） | 域名监控命令 | 单次最多 5 个，返回 RDAP/WHOIS 判定结果，不写入列表 |

提交后 GitHub Actions 会处理命令、在 Issue 中回复结果并关闭 Issue；有状态变化时会提交 `data/state.json` 并重新部署 Pages。只有仓库所有者或协作者可以执行命令，其他用户的 Issue 会被拒绝并关闭。

## 工作原理

```text
GitHub Pages (public/)               GitHub Actions                    GitHub Issues
┌──────────────────────┐  读取    ┌──────────────────────────┐   创建  ┌──────────────┐
│ 只读静态控制台        │ ◄────── │ check.yml (schedule)      │ ──────► │ 告警 Issue   │
│ data/state.json      │         │ commands.yml (issue命令)  │         │ + GitHub 邮件│
└──────────────────────┘         │ ci.yml / pages.yml        │         └──────────────┘
                                 └──────────────────────────┘
                                            │ node scripts/check.mjs
                                            ▼
                                   RDAP → 404复核 → WHOIS
                                            │
                                   data/state.json 提交
                                            │
                                   build-site.mjs → _site → Pages
```

- `data/state.json`：监控列表、状态、最近检查时间、到期提醒进度与历史（公开）。
- `config.json`：仓库名、Pages 地址、巡检间隔展示值、单轮/总数上限、RDAP/WHOIS 验证参数。
- `public/`：静态前端源码；`scripts/build-site.mjs` 会把 `public/` 与运行时生成的 `data/state.json` 组合成 `_site/` 供 Pages 部署。
- `.github/workflows/check.yml`：定时巡检 + 手动 `workflow_dispatch`，提交 state 并部署 Pages。
- `.github/workflows/commands.yml`：监听新 Issue，解析 Issue Form 并执行命令。
- `.github/workflows/ci.yml`：运行 `node --test` 和语法检查。
- `.github/workflows/pages.yml`：`main` 分支静态文件变化时重新部署 Pages。

## 查询规则与已知限制

- RDAP 源：IANA RDAP bootstrap + 常见 TLD 静态回退（`.com/.net/.org/.de/.io/.dev/.app/.xyz/.top` 等）。
- WHOIS 源：静态表 + `whois.iana.org` 发现，结果缓存 24 小时；失败有 10 分钟负缓存。
- 只有 RDAP 404 且 WHOIS 也确认可注册才标记“可注册”；`.cn`、`.eu` 等没有 RDAP 源的后缀无法完成双源确认，会保持“待确认”。
- `.dev`、`.app` 使用 Google RDAP，但 `whois.nic.google` 当前可能不可解析，会标记“待确认”。
- GitHub Actions 的 `schedule` 是 best-effort：最小 5 分钟粒度，整点附近可能延迟；公开仓库 60 天无活动会自动禁用 scheduled workflow。
- 修改巡检频率：修改 `.github/workflows/check.yml` 的 cron；同时把 `config.json` 的 `intervalMinutes` 改成对应展示值。
- 每轮最多检查 `config.json` 的 `maxChecksPerRun`（默认 80）个，按最久未检查优先；超过上限的域名在后续巡检轮次处理。
- 所有操作都是异步的：Issue 提交后需等待 Actions 启动和完成，通常几十秒到几分钟。
- 纯 GitHub 免费方案不使用 Resend；通知依赖 GitHub Issue 分配与 GitHub 通知设置。如果 GitHub 通知邮件未开启，请在 GitHub 账号的 Notifications 设置中启用 Issue 相关通知。

## 本地开发与验证

要求 Node.js 20+（GitHub Actions 使用 Node 22）。无需 `npm install`。

```powershell
npm test             # 单元测试
npm run check        # 语法检查
npm run build        # 生成 _site/
npm run preview      # 构建并在 http://127.0.0.1:8100/ 预览
```

本地完整检查（会修改 `data/state.json`，不创建 GitHub Issue）：

```powershell
node scripts/check.mjs --source manual --notify=false
```

本地测试 Issue 命令（需要构造事件文件，示例见 `test/`）。

## 配置

`config.json` 字段：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `repo` | `luwei571/domain-watch` | 仓库 `owner/name`，用于 Issue 链接与通知 API |
| `publicUrl` | `https://luwei571.github.io/domain-watch/` | 部署后的 Pages 地址，显示在 Issue 与页面中 |
| `intervalMinutes` | `30` | 仅用于页面展示；与实际 cron 保持一致 |
| `maxDomains` | `500` | 监控列表上限 |
| `maxChecksPerRun` | `80` | 单轮最多检查数量 |
| `requestTimeoutMs` | `15000` | RDAP/HTTP 超时 |
| `verification.rdapRecheck` | `true` | 是否做 RDAP 二次复核 |
| `verification.rdapRecheckDelayMs` | `700` | 两次 RDAP 间隔 |
| `verification.whoisTimeoutMs` | `10000` | WHOIS 超时 |
| `notifications.issueAssignee` | `luwei571` | 告警 Issue 的负责人（GitHub 发送通知） |

## 安全与隐私

- 不保存任何 API Key；Actions 使用内置 `GITHUB_TOKEN`（最小权限在 workflow 中声明）。
- Issue 命令只允许仓库 owner、member、collaborator 执行；其他人提交的命令会被拒绝。
- 告警 Issue 使用 `alert` 标签，不触发命令 workflow；命令 workflow 只处理带 `command` 标签的 Issue。
- 前端只读取静态 `data/state.json`，没有任何写接口、Cookie 或浏览器端 Token。
- 公开仓库的 Actions 日志和 Issue 对所有人可见；请勿在域名或 Issue 内容中写入敏感信息。
- 若需要私有监控列表，应改用私有仓库/私有数据仓库方案，而不是把敏感域名提交到本仓库。

## 目录结构

```text
.
├─ .github/
│  ├─ ISSUE_TEMPLATE/        # 添加域名 / 监控命令表单
│  └─ workflows/             # ci / pages / check / commands
├─ config.json
├─ data/state.json           # 公开状态（由 Actions 维护）
├─ lib/
│  ├─ domain.mjs             # 域名规范化
│  ├─ expiry.mjs             # 30/14/7/1 天阈值
│  ├─ providers.mjs          # RDAP + WHOIS + 二次确认
│  ├─ state.mjs              # 状态读写、增删改、历史
│  ├─ notify.mjs             # GitHub Issue 通知
│  ├─ run.mjs                # 检查执行与通知状态机
│  ├─ issue-form.mjs         # Issue Form 解析
│  └─ comments.mjs           # Issue 评论/关闭
├─ public/                   # GitHub Pages 静态前端
├─ scripts/
│  ├─ check.mjs              # 定时/手动巡检入口
│  ├─ commands.mjs           # Issue 命令入口
│  ├─ build-site.mjs         # 生成 _site/
│  └─ preview.mjs            # 本地预览
├─ test/                     # node --test 单元测试
└─ package.json
```

## License

MIT