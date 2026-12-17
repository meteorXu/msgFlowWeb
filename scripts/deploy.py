#!/usr/bin/env python3
"""可复用部署:SFTP 上传指定文件到生产 msgFlowWeb → docker compose build/up → 校验镜像标记。

用法:
  MFPW=<ssh密码> python scripts/deploy.py \
      --files src/app/globals.css src/components/header.tsx \
      --markers no-scrollbar overflow-x

约定:compose 在 deploy/debian(service=app);先 export POSTGRES_PASSWORD 再 compose。
密码只从环境变量 MFPW 读,不落盘。
"""
import argparse
import os
import sys
import posixpath
import paramiko

HOST, USER = "43.133.197.160", "22"
SSH_USER = "root"
REMOTE_ROOT = "/app/msgFlowWeb"
COMPOSE_DIR = "/app/msgFlowWeb/deploy/debian"
ENV_FILE = "/app/msgflowweb.env"
LOCAL_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def get_pw():
    pw = os.environ.get("MFPW")
    if not pw:
        sys.exit("no password: set MFPW")
    return pw


def run(cli, cmd, stream=False, timeout=2400):
    chan = cli.get_transport().open_session()
    chan.settimeout(timeout)
    chan.exec_command(cmd)
    buf = []
    while True:
        while chan.recv_ready():
            d = chan.recv(4096).decode(errors="replace")
            buf.append(d)
            if stream:
                sys.stdout.write(d); sys.stdout.flush()
        while chan.recv_stderr_ready():
            d = chan.recv_stderr(4096).decode(errors="replace")
            buf.append(d)
            if stream:
                sys.stdout.write(d); sys.stdout.flush()
        if chan.exit_status_ready() and not chan.recv_ready() and not chan.recv_stderr_ready():
            break
    return chan.recv_exit_status(), "".join(buf)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--files", nargs="+", required=True, help="repo-relative paths to upload")
    ap.add_argument("--rm", nargs="*", default=[], help="repo-relative paths to delete on server before build")
    ap.add_argument("--markers", nargs="*", default=[], help="strings expected in .next/server after build")
    ap.add_argument("--routes", nargs="*", default=["/home"], help="paths to curl for http status")
    args = ap.parse_args()

    cli = paramiko.SSHClient()
    cli.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    cli.connect(HOST, port=int(USER), username=SSH_USER, password=get_pw(), timeout=20)

    # 先建好所有目标文件的父目录(SFTP put 不会自动创建)。
    remote_dirs = sorted({posixpath.dirname(posixpath.join(REMOTE_ROOT, rel)) for rel in args.files})
    for d in remote_dirs:
        run(cli, f"mkdir -p '{d}'", timeout=30)

    sftp = cli.open_sftp()
    for rel in args.files:
        local = os.path.join(LOCAL_ROOT, rel.replace("/", os.sep))
        remote = posixpath.join(REMOTE_ROOT, rel)
        sftp.put(local, remote)
        print(f"[uploaded] {rel}")
    sftp.close()

    for rel in args.rm:
        remote = posixpath.join(REMOTE_ROOT, rel)
        rc, _ = run(cli, f"rm -f '{remote}' && echo removed", timeout=30)
        print(f"[removed] {rel}")

    pgpw = f"export POSTGRES_PASSWORD=\"$(grep -E '^POSTGRES_PASSWORD=' {ENV_FILE} | cut -d= -f2-)\""
    print("\n===== docker compose build app =====")
    rc, _ = run(cli, f"cd {COMPOSE_DIR} && {pgpw} && test -n \"$POSTGRES_PASSWORD\" && echo PGPW_OK && docker compose build app", stream=True)
    print(f"\n[build rc={rc}]")
    if rc != 0:
        cli.close(); sys.exit("BUILD FAILED")

    print("\n===== docker compose up -d app =====")
    rc, _ = run(cli, f"cd {COMPOSE_DIR} && {pgpw} && docker compose up -d app", stream=True, timeout=600)
    print(f"\n[up rc={rc}]")

    print("\n===== verify runtime env =====")
    rc, o = run(cli, 'docker exec msgflow-web sh -c \'printf %s "$DATABASE_URL" | wc -c\'', timeout=60)
    db_len = o.strip()
    print(f"DATABASE_URL bytes: {db_len}")
    if not db_len.isdigit() or int(db_len) <= 0:
        cli.close()
        sys.exit("EMPTY DATABASE_URL: env_file was overridden; container cannot reach the database")

    print("\n===== verify =====")
    for m in args.markers:
        rc, o = run(cli, f"docker exec msgflow-web sh -c 'grep -rl \"{m}\" .next 2>/dev/null | wc -l'", timeout=60)
        print(f"marker {m!r}: {o.strip()}")
    rc, o = run(cli, "sleep 18; docker ps --format '{{.Names}}\\t{{.Status}}' | grep msgflow-web", timeout=60)
    print(f"container: {o.strip()}")
    for r in args.routes:
        rc, o = run(cli, f"curl -s -o /dev/null -w '%{{http_code}}' https://www.msgflow.vip{r}", timeout=60)
        print(f"http {r}: {o.strip()}")
    rc, o = run(cli, "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/health", timeout=60)
    print(f"http /api/health: {o.strip()}")
    if o.strip() != "200":
        cli.close()
        sys.exit("UNHEALTHY: /api/health is not 200 after the deploy")
    cli.close()


if __name__ == "__main__":
    main()
