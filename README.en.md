# Domain Watch

Domain availability and expiry monitor running entirely on **GitHub Pages + GitHub Actions + GitHub Issues**: one public repository, **no always-on server, no Cloudflare resources, zero npm dependencies**.

- Live dashboard: <https://luwei571.github.io/domain-watch/>
- Repository: <https://github.com/luwei571/domain-watch>

> This is a public repository: `data/state.json`, the watchlist and alert Issues are public. Do not add sensitive domains.

## What it does

- Checks watched domains on a schedule (about every 30 minutes by default; GitHub Actions cron may be delayed).
- **RDAP first**: when RDAP returns 404, it re-checks RDAP, then verifies with WHOIS. A domain is marked **available** only when both sources confirm it.
- Conflicts, WHOIS failures, or missing verification sources are marked **needs review** and never trigger an available alert.
- Registered domains get expiry reminders at **30 / 14 / 7 / 1 days** before expiration, once per threshold per expiry date; a renewal or new expiry date resets the reminders.
- Notifications are created as **GitHub Issues** (labels `alert` + `available`/`expiry`, assigned to the owner); GitHub sends notification emails according to your GitHub notification settings.
- GitHub Pages serves a read-only static dashboard with search, filters, sorting, expandable details, per-domain history, and CSV export.

## Manage everything through GitHub Issues

Use the buttons on the dashboard or go to Issues → New issue:

| Action | Issue template | Notes |
| --- | --- | --- |
| Add domains | 添加监控域名 | Paste a list; optionally check immediately |
| Check all | 域名监控命令 | Checks all active domains, up to the per-run limit |
| Check selected | 域名监控命令 | Provide watched domains |
| Remove | 域名监控命令 | Removes from the list and records history |
| Pause / Resume | 域名监控命令 | Paused domains are skipped by scheduled checks |
| Probe only | 域名监控命令 | Up to 5 domains; returns RDAP/WHOIS result without adding |

The command workflow updates state, comments the result on the Issue, closes it, and deploys Pages when state changed. Only the repository owner, members, and collaborators may run commands; other Issues are rejected and closed.

## Architecture

```text
GitHub Pages (public/)          GitHub Actions                  GitHub Issues
┌──────────────────────┐ read   ┌────────────────────────┐ create ┌───────────────┐
│ static dashboard     │ ◄───── │ check.yml (schedule)   │ ─────► │ alert Issues  │
│ data/state.json      │        │ commands.yml (issues)  │        │ GitHub emails │
└──────────────────────┘        │ ci.yml / pages.yml     │        └───────────────┘
                                └────────────────────────┘
                                             │ node scripts/check.mjs
                                             ▼
                                  RDAP → RDAP recheck → WHOIS
                                             │
                                  commit data/state.json
                                             │
                                  build-site.mjs → _site → Pages
```

- `data/state.json`: public watchlist, statuses, check timestamps, expiry progress, and history.
- `config.json`: repo name, Pages URL, display interval, limits, verification parameters.
- `public/`: static frontend source; `scripts/build-site.mjs` combines `public/` and runtime state into `_site/` for Pages.
- `.github/workflows/check.yml`: scheduled checks plus manual `workflow_dispatch`, commits state and deploys Pages.
- `.github/workflows/commands.yml`: parses new Issue Forms and applies commands.
- `.github/workflows/ci.yml`: runs `node --test` and syntax checks.
- `.github/workflows/pages.yml`: redeploys Pages when static files or state change on `main`.

## Query rules and limitations

- RDAP: IANA bootstrap with static fallbacks for common TLDs (`.com/.net/.org/.de/.io/.dev/.app/.xyz/.top`, etc.).
- WHOIS: static map + `whois.iana.org` discovery, 24-hour cache and 10-minute negative cache.
- Only RDAP 404 + WHOIS confirmation yields **available**; TLDs without RDAP (`.cn`, `.eu`, ...) remain **unknown**.
- `.dev` and `.app` use Google RDAP, but `whois.nic.google` may not resolve; these stay **needs review**.
- GitHub Actions `schedule` is best-effort: 5-minute minimum granularity, delays around the top of the hour, and scheduled workflows in public repos are disabled after 60 days of repository inactivity.
- To change cadence, edit the cron in `.github/workflows/check.yml` and update `intervalMinutes` in `config.json` for display.
- Each run checks at most `maxChecksPerRun` (default 80) least-recently-checked active domains.
- Everything is asynchronous: after submitting an Issue, wait for Actions to start and finish (tens of seconds to a few minutes).
- This pure GitHub Free setup does not use Resend; alerts rely on GitHub Issue assignment and GitHub notifications. Make sure Issue notifications are enabled in your GitHub notification settings.

## Local development

Requires Node.js 20+ (Actions use Node 22). No `npm install` is needed.

```bash
npm test             # unit tests
npm run check        # syntax check
npm run build        # build _site/
npm run preview      # build and preview at http://127.0.0.1:8100/
node scripts/check.mjs --source manual --notify=false   # full local check, no GitHub Issues
```

## Configuration

`config.json`:

| Field | Default | Purpose |
| --- | --- | --- |
| `repo` | `luwei571/domain-watch` | `owner/name`, used for Issue links and notification API |
| `publicUrl` | `https://luwei571.github.io/domain-watch/` | Published Pages URL shown in Issues and UI |
| `intervalMinutes` | `30` | Display only; keep in sync with the workflow cron |
| `maxDomains` | `500` | Watchlist size limit |
| `maxChecksPerRun` | `80` | Max domains checked per run |
| `requestTimeoutMs` | `15000` | HTTP timeout |
| `verification.rdapRecheck` | `true` | Double-check RDAP before WHOIS |
| `verification.rdapRecheckDelayMs` | `700` | Delay between RDAP requests |
| `verification.whoisTimeoutMs` | `10000` | WHOIS timeout |
| `notifications.issueAssignee` | `luwei571` | Assignee for alert Issues |

## Security and privacy

- No API keys are stored; workflows use the built-in `GITHUB_TOKEN` with explicit minimal permissions.
- Issue commands are accepted only from the repository owner, members, or collaborators.
- Alert Issues use the `alert` label and are ignored by the command workflow; only `command` Issues are processed.
- The frontend only reads static `data/state.json`; there are no write APIs, cookies, or browser tokens.
- Actions logs and Issues in a public repository are public. Do not put sensitive information in domains or Issue content.
- For a private watchlist, use a private repository / private data repository instead of this public setup.

## License

MIT