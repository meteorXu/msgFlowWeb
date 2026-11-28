# Agent Network and Proxy Guide

This note records the network boundary used when maintaining msgFlowWeb. It is
written for future agents so they do not turn a one-off Git workaround into a
runtime configuration.

## Default: direct connections

Use direct network access by default for:

- `npm ci`, `npm run build`, and Next.js font downloads.
- `prisma migrate deploy` and database connections.
- `https://www.msgflow.vip` health checks and browser verification.
- GitHub API, GitHub Actions logs, and repository fetches.

Do not add `HTTP_PROXY`, `HTTPS_PROXY`, or `ALL_PROXY` to `.env`,
`.env.production`, Docker Compose, systemd, or GitHub Actions Secrets.

## Git push exception

`http_proxy` / `https_proxy` is only a temporary Git transport workaround when
the GitHub remote cannot be reached directly. It must not be treated as an
application proxy or a permanent repository setting.

Prefer a scoped command rather than exporting proxy variables for the whole
PowerShell session:

```powershell
git -c http.proxy=http://127.0.0.1:7890 `
    -c https.proxy=http://127.0.0.1:7890 `
    push origin master
```

If a temporary environment variable is unavoidable, remove it immediately
after the push:

```powershell
$env:http_proxy = 'http://127.0.0.1:7890'
$env:https_proxy = 'http://127.0.0.1:7890'
git push origin master
Remove-Item Env:http_proxy, Env:https_proxy -ErrorAction SilentlyContinue
```

Never commit proxy values to `.git/config`, deploy scripts, or workflow files.
If the direct connection works, omit the proxy entirely.

## Verification order

1. Try the GitHub remote and public site directly.
2. If only Git transport fails, use a command-scoped proxy for that one push.
3. Confirm `git ls-remote` or the remote-tracking branch after the push.
4. Confirm the GitHub Actions run, then confirm the deployed site.

A successful push only proves that Git transport worked. It does not prove the
image built, the container restarted, or production is healthy.
