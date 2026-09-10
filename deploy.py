#!/usr/bin/env python3
"""
自动部署脚本 - 将 msgFlowWeb 和 msgflowtrading 的更改部署到生产服务器
使用方法: python deploy.py
"""

import os
import sys
from pathlib import Path
import subprocess

# 服务器配置
SERVER_HOST = "43.133.197.160"
SERVER_USER = "root"
SERVER_MSGFLOW_WEB_PATH = "/opt/msgflow/msgFlowWeb"
SERVER_MSGFLOW_TRADING_PATH = "/opt/msgflow/msgflowtrading"

# 本地路径
LOCAL_MSGFLOW_WEB = Path(__file__).parent / "msgFlowWeb"
LOCAL_MSGFLOW_TRADING = Path(__file__).parent / "msgflowtrading"

def run_command(cmd, cwd=None, check=True):
    """执行命令并返回输出"""
    print(f"[执行] {cmd}")
    result = subprocess.run(
        cmd,
        shell=True,
        cwd=cwd,
        capture_output=True,
        text=True,
        encoding='utf-8',
        errors='replace'
    )
    if check and result.returncode != 0:
        print(f"[错误] 命令执行失败:")
        print(result.stderr)
        sys.exit(1)
    return result.stdout.strip()

def check_git_status(repo_path, repo_name):
    """检查 git 仓库状态"""
    print(f"\n{'='*60}")
    print(f"检查 {repo_name} 仓库状态...")
    print(f"{'='*60}")

    # 检查是否有未提交的更改
    status = run_command("git status --porcelain", cwd=repo_path)
    if status:
        print(f"[警告] {repo_name} 有未提交的更改:")
        print(status)
        response = input("是否继续部署? (y/n): ")
        if response.lower() != 'y':
            print("部署已取消")
            sys.exit(0)

    # 检查是否有未推送的提交
    unpushed = run_command("git log origin/master..HEAD --oneline", cwd=repo_path, check=False)
    if unpushed:
        print(f"[警告] {repo_name} 有未推送的提交:")
        print(unpushed)
        response = input("是否推送并继续部署? (y/n): ")
        if response.lower() == 'y':
            print(f"推送 {repo_name} 到远程...")
            run_command("git push origin master", cwd=repo_path)
        else:
            print("部署已取消")
            sys.exit(0)

def deploy_to_server():
    """部署到生产服务器"""
    print(f"\n{'='*60}")
    print("开始部署到生产服务器...")
    print(f"{'='*60}")

    # 生成部署脚本
    deploy_script = f"""
set -e

echo "=== 拉取 msgFlowWeb 最新代码 ==="
cd {SERVER_MSGFLOW_WEB_PATH}
git pull origin master

echo ""
echo "=== 拉取 msgflowtrading 最新代码 ==="
cd {SERVER_MSGFLOW_TRADING_PATH}
git pull origin master

echo ""
echo "=== 设置环境变量 ==="
export POSTGRES_PASSWORD="$(grep '^POSTGRES_PASSWORD=' /opt/msgflow/msgflowweb.env | cut -d= -f2-)"

echo ""
echo "=== 重新构建 Docker 镜像 ==="
cd {SERVER_MSGFLOW_WEB_PATH}/deploy/debian
docker compose build app

echo ""
echo "=== 重启应用容器 ==="
docker compose up -d app

echo ""
echo "=== 等待服务启动 ==="
sleep 5

echo ""
echo "=== 检查容器状态 ==="
docker compose ps

echo ""
echo "=== 验证服务健康状态 ==="
curl -s -o /dev/null -w "HTTP Status: %{{http_code}}\\n" https://www.msgflow.vip/admin/ocr || echo "服务验证失败"

echo ""
echo "部署完成！"
"""

    # 通过 SSH 执行部署脚本
    ssh_command = f'ssh {SERVER_USER}@{SERVER_HOST} "bash -s"'
    print(f"[执行] SSH 连接到 {SERVER_HOST}...")

    process = subprocess.Popen(
        ssh_command,
        shell=True,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding='utf-8',
        errors='replace'
    )

    stdout, stderr = process.communicate(input=deploy_script)

    print(stdout)
    if stderr:
        print("[stderr]", stderr)

    if process.returncode != 0:
        print(f"[错误] 部署失败，退出码: {process.returncode}")
        sys.exit(1)

def main():
    print("""
╔═══════════════════════════════════════════════════════════╗
║          msgFlow 生产环境部署脚本                          ║
║          服务器: 43.133.197.160                           ║
╚═══════════════════════════════════════════════════════════╝
    """)

    # 检查本地仓库状态
    if LOCAL_MSGFLOW_WEB.exists():
        check_git_status(LOCAL_MSGFLOW_WEB, "msgFlowWeb")
    else:
        print(f"[警告] 未找到 msgFlowWeb 仓库: {LOCAL_MSGFLOW_WEB}")

    if LOCAL_MSGFLOW_TRADING.exists():
        check_git_status(LOCAL_MSGFLOW_TRADING, "msgflowtrading")
    else:
        print(f"[警告] 未找到 msgflowtrading 仓库: {LOCAL_MSGFLOW_TRADING}")

    # 确认部署
    print(f"\n{'='*60}")
    print("准备部署到生产服务器")
    print(f"{'='*60}")
    response = input("确认开始部署? (y/n): ")
    if response.lower() != 'y':
        print("部署已取消")
        sys.exit(0)

    # 执行部署
    deploy_to_server()

    print(f"\n{'='*60}")
    print("✅ 部署成功完成！")
    print("请访问 https://www.msgflow.vip/admin/ocr 验证新功能")
    print(f"{'='*60}\n")

if __name__ == "__main__":
    main()
