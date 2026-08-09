#!/usr/bin/env python3
"""查生产 DB:某频道最近 N 张图的 ocrStatus / OCR 文字长度 / 消息时间。
密码取 env MFPW。只读 SELECT。"""
import os
import sys
import paramiko

HOST, PORT, USER = "43.133.197.160", 22, "root"
ENV_FILE = "/opt/msgflow/msgflowweb.env"
CHANNEL = sys.argv[1] if len(sys.argv) > 1 else "大成路"
LIMIT = sys.argv[2] if len(sys.argv) > 2 else "12"


def run(cli, cmd, timeout=60):
    _i, o, e = cli.exec_command(cmd, timeout=timeout)
    return o.read().decode(errors="replace"), e.read().decode(errors="replace")


def main():
    pw = os.environ.get("MFPW")
    if not pw:
        sys.exit("no MFPW")
    cli = paramiko.SSHClient()
    cli.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    cli.connect(HOST, PORT, USER, pw, timeout=20)

    # 直接从 postgres 容器自身环境变量取真实用户名/库名(容器创建时就定死的)
    cenv, _ = run(cli, "docker exec msgflow-postgres printenv POSTGRES_USER POSTGRES_DB")
    lines = [l for l in cenv.strip().splitlines() if l.strip()]
    du = lines[0].strip() if len(lines) > 0 else "postgres"
    db = lines[1].strip() if len(lines) > 1 else du
    print(f"[db] user={du} db={db}")

    sql = (
        "SELECT to_char(m.\"createdAt\" + interval '8 hour','MM-DD HH24:MI') AS bj_time, "
        "mi.\"imageKey\", mi.\"ocrStatus\", COALESCE(length(mi.\"ocrText\"),0) AS textlen "
        "FROM \"MessageImage\" mi "
        "JOIN \"Message\" m ON mi.\"messageId\"=m.id "
        "JOIN \"Channel\" c ON m.\"channelId\"=c.id "
        f"WHERE c.name='{CHANNEL}' "
        f"ORDER BY m.\"createdAt\" DESC LIMIT {LIMIT};"
    )
    import base64
    b64 = base64.b64encode(sql.encode()).decode()
    cmd = f"echo {b64} | base64 -d | docker exec -i msgflow-postgres psql -U {du} -d {db} -P pager=off -f -"
    out, err = run(cli, cmd, timeout=60)
    print(out)
    if err.strip():
        print("STDERR:", err.strip()[:500])
    cli.close()


if __name__ == "__main__":
    main()
