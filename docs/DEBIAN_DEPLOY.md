# Debian bare-metal deployment

> **MANDATORY BEFORE PRODUCTION DATABASE WORK**
>
> Read
> [`PRODUCTION_USER_DELETION_2026-12-13.md`](PRODUCTION_USER_DELETION_2026-12-13.md).
> A production maintenance session executed
> `DELETE FROM "public"."User" WHERE 1=1`; cascade foreign keys removed
> subscriptions, channel stars, and page events. Never use an unqualified delete,
> never let the Web runtime connect as a PostgreSQL superuser, and require a verified
> backup plus an explicit predicate. See also
> [`DB_AUDIT_2026-12-13.md`](DB_AUDIT_2026-12-13.md).

This guide deploys msgFlowWeb onto one Tencent Cloud Debian server:

- Docker Compose runs PostgreSQL and the Next.js app.
- Docker Compose runs Redis for short-lived API cache.
- Host Nginx terminates HTTP/HTTPS and proxies to the app.
- `acme.sh` issues and renews the free TLS certificate.
- Host crontab runs scheduled jobs.

## 0. Required information

Prepare these values before starting:

- Server public IP.
- SSH username and password or SSH private key.
- Domain: `www.msgflow.vip` and optionally `msgflow.vip`.
- Real production secrets: Feishu, SMTP, OpenAI-compatible LLM keys, NextAuth, cron/internal tokens.

## 1. First login

From Windows PowerShell:

```powershell
ssh root@SERVER_PUBLIC_IP
```

If Tencent Cloud gives you a `.pem` file:

```powershell
ssh -i C:\path\to\tencent.pem root@SERVER_PUBLIC_IP
```

## 2. Base OS setup

Run on the Debian server:

```bash
apt update
apt -y upgrade
apt -y install ca-certificates curl gnupg git unzip rsync nginx socat ufw
timedatectl set-timezone Asia/Shanghai
```

Open only SSH/HTTP/HTTPS:

```bash
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
ufw status
```

Install Docker:

```bash
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
apt update
apt -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
docker version
docker compose version
```

## 3. Upload project files

Create target directories on server:

```bash
mkdir -p /app/msgFlowWeb
mkdir -p /app/shared_tmp
chmod 777 /app/shared_tmp
```

Recommended: upload from local Windows with `rsync` if available:

```powershell
rsync -av --delete `
  --exclude node_modules --exclude .next --exclude .git --exclude .env* `
  E:\msgflow\msgFlowWeb\ root@SERVER_PUBLIC_IP:/app/msgFlowWeb/
```

If `rsync` is not installed on Windows, make an archive:

```powershell
Compress-Archive -Path E:\msgflow\msgFlowWeb\* -DestinationPath E:\msgflow\msgFlowWeb.zip -Force
scp E:\msgflow\msgFlowWeb.zip root@SERVER_PUBLIC_IP:/app/
```

Then on the server:

```bash
cd /app
mv msgFlowWeb "msgFlowWeb.backup-$(date +%Y%m%d-%H%M%S)"
mkdir -p msgFlowWeb
unzip -q msgFlowWeb.zip -d msgFlowWeb
```

If you use Git, this is simpler:

```bash
cd /app
git clone YOUR_REPO_URL msgFlowWeb
```

## 4. Create production env file

On the server:

```bash
cp /app/msgFlowWeb/deploy/debian/msgflowweb.env.example /app/msgflowweb.env
chmod 600 /app/msgflowweb.env
```

Generate strong secrets:

```bash
openssl rand -base64 32
openssl rand -base64 32
openssl rand -base64 32
openssl rand -base64 32
openssl rand -base64 32
openssl rand -base64 32
```

Edit the env file:

```bash
nano /app/msgflowweb.env
```

Important:

- `POSTGRES_PASSWORD` must be a long random password.
- `NEXTAUTH_URL` should be `https://www.msgflow.vip`.
- `CRON_SECRET` value must also be placed in the crontab file later.
- `REDIS_URL` is provided by Docker Compose as `redis://redis:6379`; leave it unset in the env file unless you use an external Redis service.
- Do not put quotes around most values unless the value itself requires them.

## 5. Build and start app/database

On the server:

```bash
cd /app/msgFlowWeb
docker compose -f deploy/debian/docker-compose.yml --env-file /app/msgflowweb.env build
docker compose -f deploy/debian/docker-compose.yml --env-file /app/msgflowweb.env up -d
docker compose -f deploy/debian/docker-compose.yml --env-file /app/msgflowweb.env ps
```

The app container uses a conservative Prisma connection limit in `DATABASE_URL`.
If you later run multiple app containers, add PgBouncer between the app and
Postgres before raising app replica count aggressively.

Run database migrations:

```bash
docker compose -f deploy/debian/docker-compose.yml --env-file /app/msgflowweb.env exec app npx prisma migrate deploy
```

Create or reset the admin user:

```bash
docker compose -f deploy/debian/docker-compose.yml --env-file /app/msgflowweb.env exec app node scripts/create-admin.js yaoyao yaoyao123
```

Import channels:

```bash
docker compose -f deploy/debian/docker-compose.yml --env-file /app/msgflowweb.env exec app node scripts/split-research-channels.js
```

If `sync_config.json` is complete in msgFlowWeb:

```bash
docker compose -f deploy/debian/docker-compose.yml --env-file /app/msgflowweb.env exec app node scripts/import-channels.js
```

Check app locally on the server:

```bash
curl -I http://127.0.0.1:3000/login
docker logs --tail=200 msgflow-web
```

## 6. Configure Nginx and acme.sh SSL

Copy the initial HTTP-only Nginx template. This must be done before issuing
the certificate, because Let's Encrypt needs to access
`/.well-known/acme-challenge/` over port 80.

```bash
mkdir -p /var/www/acme-challenge/.well-known/acme-challenge
cp /app/msgFlowWeb/deploy/debian/nginx.msgflow.conf /etc/nginx/sites-available/msgflow.conf
ln -sf /etc/nginx/sites-available/msgflow.conf /etc/nginx/sites-enabled/msgflow.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx
```

Before HTTPS, point DNS:

- `www.msgflow.vip` A record -> server public IP
- `msgflow.vip` A record -> server public IP

Verify DNS on your own machine:

```powershell
nslookup www.msgflow.vip
```

Install acme.sh:

```bash
curl https://get.acme.sh | sh -s email=YOUR_EMAIL@example.com
source ~/.bashrc
~/.acme.sh/acme.sh --set-default-ca --server letsencrypt
```

Issue the certificate with webroot mode:

```bash
~/.acme.sh/acme.sh --issue \
  -d www.msgflow.vip \
  -d msgflow.vip \
  -w /var/www/acme-challenge
```

Install the certificate into stable Nginx paths. Do not point Nginx directly
at files under `~/.acme.sh`; use `--install-cert` so renewals update the
installed files and reload Nginx.

```bash
mkdir -p /etc/nginx/ssl/msgflow.vip
~/.acme.sh/acme.sh --install-cert -d www.msgflow.vip \
  --key-file /etc/nginx/ssl/msgflow.vip/key.pem \
  --fullchain-file /etc/nginx/ssl/msgflow.vip/fullchain.pem \
  --reloadcmd "systemctl reload nginx"
chmod 600 /etc/nginx/ssl/msgflow.vip/key.pem
```

Switch Nginx to the HTTPS template:

```bash
cp /app/msgFlowWeb/deploy/debian/nginx.msgflow.ssl.conf /etc/nginx/sites-available/msgflow.conf
nginx -t
systemctl reload nginx
```

Verify:

```bash
curl -I https://www.msgflow.vip/login
~/.acme.sh/acme.sh --list
```

## 7. Configure Linux crontab

Prepare crontab file:

```bash
cp /app/msgFlowWeb/deploy/debian/msgflow-cron /etc/cron.d/msgflow
nano /etc/cron.d/msgflow
```

Replace `replace-with-your-cron-secret` with the real `CRON_SECRET`.

Then:

```bash
chmod 644 /etc/cron.d/msgflow
touch /var/log/msgflow-cron.log
systemctl restart cron
tail -f /var/log/msgflow-cron.log
```

Manual test:

```bash
source /app/msgflowweb.env
curl -fsS -H "Authorization: Bearer ${CRON_SECRET}" "http://127.0.0.1:3000/api/cron/brief?force=1"
```

## 8. Deploy updates later

Before a release that changes schema constraints or database contents, take a fresh
post-approval backup. Validate a custom/tar backup with `pg_restore --list`; restore a
plain SQL backup into an isolated temporary database and query the expected tables.
Record the live foreign keys in `pg_constraint` and the user/subscription/orphan counts
described in
[`PRODUCTION_USER_DELETION_2026-12-13.md`](PRODUCTION_USER_DELETION_2026-12-13.md).
An unexpected count change must abort the release.

**Current deployment method: CI only (Git push)**

The project uses automated CI/CD. The workflow listens to the `master` branch; a push to
another branch does not deploy production. To deploy reviewed updates:

```bash
git push origin master
```

The CI/CD pipeline runs the gate, builds the image on the runner, ships it, migrates and
verifies the live site.

**Manual deployment is disabled.** `scripts/deploy.py` and the root `deploy.py` are
refusing stubs (exit 2); `setup-cicd.sh` and the trading webhook's `/deploy/manual` route
were retired for the same reason. The reason is on record in
[`../PROJECT_TODO.md`](../../msgflowtrading/PROJECT_TODO.md) item 47: a hand-run
`docker compose up` without `--env-file` started the Web container with a blank
`DATABASE_URL` and took the site down. If the site is broken and `master` is healthy,
re-run the `Deploy Web` workflow from the Actions tab (`workflow_dispatch`); do not
rebuild on the host. The host has 1.9 GB of RAM, and a Next.js build there has frozen
the site before.

## 9. Backups

Create a backup directory:

```bash
mkdir -p /app/backups
chmod 700 /app/backups
```

Manual backup:

```bash
BACKUP=/app/backups/msgflow-$(date +%F-%H%M).dump
docker exec msgflow-postgres pg_dump -U msgflow -d msgflow -Fc > "$BACKUP"
docker exec -i msgflow-postgres pg_restore --list < "$BACKUP" >/dev/null
```

The `pg_restore --list` check applies because the command above writes a custom-format
dump. It does not validate a plain SQL file. A backup still needs a periodic restore
drill into an isolated database; listing the archive checks readability and content
inventory, not full recoverability.

Add daily backup:

```bash
cat >/etc/cron.d/msgflow-backup <<'EOF'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 3 * * * root docker exec msgflow-postgres pg_dump -U msgflow -d msgflow -Fc > /app/backups/msgflow-$(date +\%F-\%H\%M).dump
45 3 * * * root find /app/backups -type f -name 'msgflow-*.dump' -mtime +14 -delete
EOF
chmod 644 /etc/cron.d/msgflow-backup
systemctl restart cron
```

## 10. Cutover checklist

Before changing DNS:

- `docker compose ps` shows app and postgres healthy.
- `curl -I http://127.0.0.1:3000/login` returns 200 or 307.
- Migrations ran successfully.
- Admin user can log in through direct IP + Nginx HTTP if DNS is already pointed.
- Cron manual request succeeds.

After DNS:

- `https://www.msgflow.vip/login` opens from browser.
- `https://www.msgflow.vip/admin/login` opens.
- DNS points to the Tencent Cloud server.
- Linux cron and the Docker containers are healthy.
