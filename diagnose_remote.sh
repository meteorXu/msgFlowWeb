#!/bin/bash
# 远端诊断脚本 - 在服务器上运行

echo "=== msgflow.vip 部署诊断 ==="
echo ""

echo "1. 检查容器状态"
cd /opt/msgflow/msgFlowWeb/deploy/debian
docker compose ps

echo ""
echo "2. 检查容器日志（最近 50 行）"
docker compose logs app --tail 50

echo ""
echo "3. 检查镜像是否包含 GSAP"
docker run --rm msgflowweb:latest sh -c "ls -la /app/node_modules/gsap 2>&1 || echo '❌ GSAP not found'"

echo ""
echo "4. 检查环境变量"
docker compose exec app env | grep -E "(NODE_ENV|DATABASE_URL|REDIS_URL)" || echo "容器未运行"

echo ""
echo "5. 检查健康检查"
docker compose exec app curl -s -o /dev/null -w "Health check: %{http_code}\n" http://127.0.0.1:3000/login || echo "❌ 容器未运行或健康检查失败"

echo ""
echo "6. 检查 package.json 中的依赖"
docker run --rm msgflowweb:latest sh -c "grep gsap /app/package.json || echo '❌ GSAP not in package.json'"

echo ""
echo "=== 诊断完成 ==="
