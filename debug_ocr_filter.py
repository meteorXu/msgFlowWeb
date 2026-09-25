#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""调试OCR筛选逻辑"""

import paramiko
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', errors='replace')

HOST = "43.133.197.160"
USERNAME = "root"
PASSWORD = "Xulx1108"
PORT = 22

def main():
    try:
        print(f"正在连接到 {HOST}...")
        ssh = paramiko.SSHClient()
        ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        ssh.connect(HOST, PORT, USERNAME, PASSWORD, timeout=10)
        print("[OK] SSH 连接成功\n")

        # 1. 查询今天的 OcrFailureEvent
        print("=" * 60)
        print("查询今天的 OcrFailureEvent（前5条）")
        print("=" * 60)

        query_cmd = '''docker exec msgflow-postgres psql -U msgflow -d msgflow -c "
SELECT
  id,
  \\"channelName\\",
  \\"rootImageKey\\",
  \\"errorCode\\",
  \\"requestStatus\\",
  \\"occurredAt\\"
FROM \\"OcrFailureEvent\\"
WHERE \\"occurredAt\\" >= '2026-09-25 00:00:00'
  AND \\"occurredAt\\" <= '2026-09-25 23:59:59'
  AND \\"requestStatus\\" != 'resolved'
  AND status IN ('error', 'failed')
LIMIT 5;
"'''

        stdin, stdout, stderr = ssh.exec_command(query_cmd)
        print(stdout.read().decode('utf-8', errors='replace'))

        # 2. 检查这些记录在 MessageImage 表中的状态
        print("\n" + "=" * 60)
        print("检查对应的 MessageImage 记录")
        print("=" * 60)

        # 先获取一个 rootImageKey
        query_cmd2 = '''docker exec msgflow-postgres psql -U msgflow -d msgflow -t -c "
SELECT \\"rootImageKey\\"
FROM \\"OcrFailureEvent\\"
WHERE \\"occurredAt\\" >= '2026-09-25 00:00:00'
LIMIT 1;
"'''

        stdin, stdout, stderr = ssh.exec_command(query_cmd2)
        root_key = stdout.read().decode('utf-8', errors='replace').strip()

        if root_key:
            print(f"检查 rootImageKey: {root_key}")

            query_cmd3 = f'''docker exec msgflow-postgres psql -U msgflow -d msgflow -c "
SELECT \\"imageKey\\", \\"ocrStatus\\", LENGTH(\\"ocrText\\") as text_length
FROM \\"MessageImage\\"
WHERE \\"imageKey\\" = '{root_key}';
"'''

            stdin, stdout, stderr = ssh.exec_command(query_cmd3)
            result = stdout.read().decode('utf-8', errors='replace')
            print(result)

            if '(0 rows)' in result:
                print("\n[重要] MessageImage 表中没有此记录，currentOcrStatus 会是 'missing'")

        # 3. 检查 status 字段的值
        print("\n" + "=" * 60)
        print("检查 status 字段（应该是 'error' 或 'failed'）")
        print("=" * 60)

        query_cmd4 = '''docker exec msgflow-postgres psql -U msgflow -d msgflow -c "
SELECT DISTINCT status
FROM \\"OcrFailureEvent\\"
WHERE \\"occurredAt\\" >= '2026-09-25 00:00:00';
"'''

        stdin, stdout, stderr = ssh.exec_command(query_cmd4)
        print(stdout.read().decode('utf-8', errors='replace'))

        # 4. 检查 TERMINAL_FAILURE_EVENT_STATUSES 常量
        print("\n" + "=" * 60)
        print("检查代码中的 TERMINAL_FAILURE_EVENT_STATUSES")
        print("=" * 60)
        print("代码定义: new Set(['error', 'failed'])")
        print("数据库中的 status 应该匹配这些值")

        ssh.close()

    except Exception as e:
        print(f"[ERROR] {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)

if __name__ == "__main__":
    main()
