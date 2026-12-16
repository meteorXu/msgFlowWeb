#!/bin/bash
# Investment Style Migration Script for Docker PostgreSQL
# 在生产服务器上执行：bash scripts/migrate-investment-style-docker.sh

set -e

echo "=== 投资风格标签迁移脚本 ==="
echo ""

# 1. 添加列
echo "1. 添加 investmentStyle 列..."
docker exec msgflow-postgres psql -U postgres -d msgflow -c "ALTER TABLE \"Channel\" ADD COLUMN IF NOT EXISTS \"investmentStyle\" TEXT;"

# 2. 查看当前频道
echo ""
echo "2. 当前活跃频道列表："
docker exec msgflow-postgres psql -U postgres -d msgflow -t -c "SELECT name, \"investmentStyle\" FROM \"Channel\" WHERE \"isActive\" = true AND \"isListed\" = true ORDER BY weight DESC LIMIT 20;"

# 3. 设置投资风格标签
echo ""
echo "3. 设置投资风格标签..."

docker exec msgflow-postgres psql -U postgres -d msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '短线' WHERE name LIKE '%复盘哥%' AND \"isActive\" = true;"
echo "  ✓ 短线 - 复盘哥"

docker exec msgflow-postgres psql -U postgres -d msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '短线' WHERE name LIKE '%博弈大师%' AND \"isActive\" = true;"
echo "  ✓ 短线 - 博弈大师"

docker exec msgflow-postgres psql -U postgres -d msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '中长线' WHERE name LIKE '%私募机构圈%' AND \"isActive\" = true;"
echo "  ✓ 中长线 - 私募机构圈"

docker exec msgflow-postgres psql -U postgres -d msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '中长线' WHERE name LIKE '%价值投资%' AND \"isActive\" = true;"
echo "  ✓ 中长线 - 价值投资"

docker exec msgflow-postgres psql -U postgres -d msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '盘面分析' WHERE name LIKE '%大成路%' AND \"isActive\" = true;"
echo "  ✓ 盘面分析 - 大成路"

docker exec msgflow-postgres psql -U postgres -d msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '题材' WHERE (name LIKE '%题材%' OR name LIKE '%热点%') AND \"isActive\" = true;"
echo "  ✓ 题材 - 相关频道"

docker exec msgflow-postgres psql -U postgres -d msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '技术' WHERE (name LIKE '%技术%' OR name LIKE '%量化%') AND \"isActive\" = true;"
echo "  ✓ 技术 - 相关频道"

# 4. 验证结果
echo ""
echo "4. 验证结果："
docker exec msgflow-postgres psql -U postgres -d msgflow -c "SELECT name, \"investmentStyle\", weight FROM \"Channel\" WHERE \"isActive\" = true AND \"isListed\" = true ORDER BY weight DESC;"

echo ""
echo "=== ✅ 迁移完成！==="
echo "请访问 https://www.msgflow.vip/zhibojian 查看效果"
