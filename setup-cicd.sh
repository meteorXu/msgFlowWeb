#!/bin/bash
# ============================================
# msgFlowWeb CI/CD 部署配置脚本
# ============================================
# 用途：在腾讯云服务器上配置自动部署
# 执行方式：ssh root@43.133.197.160 < setup-cicd.sh
# ============================================

set -e

echo "=========================================="
echo "  配置 msgFlowWeb CI/CD 自动部署"
echo "=========================================="
echo ""

# 配置变量
REPO_URL="https://github.com/meteorXu/msgFlowWeb.git"
PROJECT_DIR="/opt/msgflow/msgFlowWeb"
DEPLOY_BRANCH="master"
WEBHOOK_PORT="9000"
DEPLOY_USER="root"

# Step 1: 检查项目目录
echo "[1/7] 检查项目目录..."
if [ ! -d "$PROJECT_DIR" ]; then
    echo "✗ 错误：项目目录不存在 $PROJECT_DIR"
    exit 1
fi

cd $PROJECT_DIR
echo "✓ 项目目录存在"
echo ""

# Step 2: 初始化 Git 仓库（如果不是）
echo "[2/7] 初始化 Git 仓库..."
if [ ! -d ".git" ]; then
    echo "  初始化 Git 仓库并关联远程..."
    git init
    git remote add origin $REPO_URL
    git fetch origin
    git checkout -b $DEPLOY_BRANCH
    git branch --set-upstream-to=origin/$DEPLOY_BRANCH $DEPLOY_BRANCH
    git reset --hard origin/$DEPLOY_BRANCH
    echo "✓ Git 仓库初始化完成"
else
    echo "  Git 仓库已存在，检查远程..."
    if ! git remote | grep -q origin; then
        git remote add origin $REPO_URL
    fi
    git remote set-url origin $REPO_URL
    git fetch origin
    echo "✓ Git 仓库已更新"
fi
echo ""

# Step 3: 创建部署脚本
echo "[3/7] 创建部署脚本..."
cat > /usr/local/bin/msgflow-deploy << 'DEPLOY_SCRIPT'
#!/bin/bash
# msgFlowWeb 自动部署脚本
set -e

PROJECT_DIR="/opt/msgflow/msgFlowWeb"
ENV_FILE="/opt/msgflow/msgflowweb.env"
LOG_FILE="/var/log/msgflow-deploy.log"
DEPLOY_BRANCH="master"

# 日志函数
log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a $LOG_FILE
}

log "=========================================="
log "开始自动部署 msgFlowWeb"
log "=========================================="

# 1. 进入项目目录
cd $PROJECT_DIR || exit 1
log "✓ 进入项目目录"

# 2. 拉取最新代码
log "拉取最新代码..."
git fetch origin
BEFORE_COMMIT=$(git rev-parse HEAD)
git reset --hard origin/$DEPLOY_BRANCH
AFTER_COMMIT=$(git rev-parse HEAD)

if [ "$BEFORE_COMMIT" == "$AFTER_COMMIT" ]; then
    log "⚠ 代码无变化，跳过部署"
    exit 0
fi

log "✓ 代码已更新：$BEFORE_COMMIT -> $AFTER_COMMIT"

# 3. 检查是否需要安装依赖
if git diff --name-only $BEFORE_COMMIT $AFTER_COMMIT | grep -q "package.json\|package-lock.json"; then
    log "检测到依赖变化，重新安装..."
    npm ci --production=false
    log "✓ 依赖已更新"
else
    log "依赖无变化，跳过安装"
fi

# 4. 导出环境变量
export POSTGRES_PASSWORD=$(grep '^POSTGRES_PASSWORD=' $ENV_FILE | cut -d= -f2-)
if [ -z "$POSTGRES_PASSWORD" ]; then
    log "✗ 错误：无法读取 POSTGRES_PASSWORD"
    exit 1
fi
log "✓ 环境变量已导出"

# 5. 构建 Docker 镜像
log "构建 Docker 镜像..."
cd deploy/debian
docker compose build app
log "✓ Docker 镜像构建完成"

# 6. 重启服务
log "重启服务..."
docker compose up -d app
log "✓ 服务已重启"

# 7. 等待容器启动
log "等待容器启动..."
sleep 5

# 8. 验证部署
CONTAINER_STATUS=$(docker compose ps app --format json 2>/dev/null | jq -r '.[0].State' 2>/dev/null || echo "unknown")
if [ "$CONTAINER_STATUS" == "running" ]; then
    log "✓ 容器状态：运行中"
else
    log "✗ 容器状态：$CONTAINER_STATUS"
    docker compose logs --tail=50 app | tee -a $LOG_FILE
    exit 1
fi

HTTP_CODE=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/ || echo "000")
if [ "$HTTP_CODE" == "200" ] || [ "$HTTP_CODE" == "307" ]; then
    log "✓ HTTP 健康检查：通过 ($HTTP_CODE)"
else
    log "✗ HTTP 健康检查：失败 ($HTTP_CODE)"
    exit 1
fi

log "=========================================="
log "部署成功！Commit: $AFTER_COMMIT"
log "=========================================="
DEPLOY_SCRIPT

chmod +x /usr/local/bin/msgflow-deploy
echo "✓ 部署脚本已创建：/usr/local/bin/msgflow-deploy"
echo ""

# Step 4: 安装 webhook 工具（用于 GitHub Webhook）
echo "[4/7] 安装 webhook 工具..."
if ! command -v webhook &> /dev/null; then
    echo "  安装 webhook..."
    apt-get update -qq
    apt-get install -y webhook
    echo "✓ webhook 已安装"
else
    echo "✓ webhook 已存在"
fi
echo ""

# Step 5: 创建 webhook 配置
echo "[5/7] 创建 webhook 配置..."
mkdir -p /etc/webhook
cat > /etc/webhook/hooks.json << 'WEBHOOK_CONFIG'
[
  {
    "id": "msgflow-deploy",
    "execute-command": "/usr/local/bin/msgflow-deploy",
    "command-working-directory": "/opt/msgflow/msgFlowWeb",
    "response-message": "Deployment triggered",
    "trigger-rule": {
      "and": [
        {
          "match": {
            "type": "payload-hash-sha256",
            "secret": "WEBHOOK_SECRET_PLACEHOLDER",
            "parameter": {
              "source": "header",
              "name": "X-Hub-Signature-256"
            }
          }
        },
        {
          "match": {
            "type": "value",
            "value": "refs/heads/master",
            "parameter": {
              "source": "payload",
              "name": "ref"
            }
          }
        }
      ]
    }
  }
]
WEBHOOK_CONFIG

# 生成随机 webhook secret
WEBHOOK_SECRET=$(openssl rand -hex 32)
sed -i "s/WEBHOOK_SECRET_PLACEHOLDER/$WEBHOOK_SECRET/g" /etc/webhook/hooks.json

echo "✓ webhook 配置已创建"
echo ""
echo "⚠️  重要：请保存以下 Webhook Secret，稍后配置 GitHub 时需要"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "Webhook Secret: $WEBHOOK_SECRET"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# 保存 secret 到文件
echo "WEBHOOK_SECRET=$WEBHOOK_SECRET" > /etc/webhook/secret.env
chmod 600 /etc/webhook/secret.env
echo "Secret 已保存到：/etc/webhook/secret.env"
echo ""

# Step 6: 创建 systemd 服务
echo "[6/7] 创建 systemd 服务..."
cat > /etc/systemd/system/msgflow-webhook.service << 'SERVICE_CONFIG'
[Unit]
Description=msgFlowWeb GitHub Webhook Service
After=network.target

[Service]
Type=simple
User=root
ExecStart=/usr/bin/webhook -hooks /etc/webhook/hooks.json -port 9000 -verbose
Restart=on-failure
RestartSec=5s

[Install]
WantedBy=multi-user.target
SERVICE_CONFIG

systemctl daemon-reload
systemctl enable msgflow-webhook
systemctl restart msgflow-webhook
echo "✓ systemd 服务已创建并启动"
echo ""

# Step 7: 配置防火墙（如果有）
echo "[7/7] 配置防火墙..."
if command -v ufw &> /dev/null; then
    ufw allow 9000/tcp
    echo "✓ 防火墙已允许端口 9000"
elif command -v firewall-cmd &> /dev/null; then
    firewall-cmd --permanent --add-port=9000/tcp
    firewall-cmd --reload
    echo "✓ 防火墙已允许端口 9000"
else
    echo "⚠️  未检测到防火墙，请手动检查端口 9000 是否开放"
fi
echo ""

# 验证 webhook 服务
echo "验证 webhook 服务..."
sleep 2
if systemctl is-active --quiet msgflow-webhook; then
    echo "✓ webhook 服务运行中"
    echo ""
    echo "测试 webhook 端点："
    curl -s http://127.0.0.1:9000/hooks/msgflow-deploy -X POST -d '{}' || true
else
    echo "✗ webhook 服务启动失败"
    systemctl status msgflow-webhook
fi
echo ""

# 打印配置总结
echo "=========================================="
echo "  CI/CD 配置完成！"
echo "=========================================="
echo ""
echo "📋 配置信息："
echo "  - Webhook URL: http://43.133.197.160:9000/hooks/msgflow-deploy"
echo "  - Webhook Secret: 见上方或 /etc/webhook/secret.env"
echo "  - 部署脚本: /usr/local/bin/msgflow-deploy"
echo "  - 部署日志: /var/log/msgflow-deploy.log"
echo ""
echo "🔧 下一步操作："
echo "  1. 登录 GitHub: https://github.com/meteorXu/msgFlowWeb/settings/hooks"
echo "  2. 点击 'Add webhook'"
echo "  3. 填写："
echo "     - Payload URL: http://43.133.197.160:9000/hooks/msgflow-deploy"
echo "     - Content type: application/json"
echo "     - Secret: (使用上面显示的 Webhook Secret)"
echo "     - 勾选: Just the push event"
echo "  4. 点击 'Add webhook'"
echo ""
echo "✅ 测试自动部署："
echo "  git push origin master"
echo ""
echo "📊 查看部署日志："
echo "  tail -f /var/log/msgflow-deploy.log"
echo ""
echo "🔄 手动触发部署："
echo "  /usr/local/bin/msgflow-deploy"
echo ""
