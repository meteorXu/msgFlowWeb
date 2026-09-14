#!/bin/bash
# 在生产服务器上执行此脚本来设置投资风格标签

# 1. 添加 investmentStyle 列（如果还没有）
sudo -u postgres psql msgflow -c "ALTER TABLE \"Channel\" ADD COLUMN IF NOT EXISTS \"investmentStyle\" TEXT;"

# 2. 查看当前所有活跃频道
echo "=== 当前所有活跃频道 ==="
sudo -u postgres psql msgflow -c "SELECT id, name, description, \"investmentStyle\" FROM \"Channel\" WHERE \"isActive\" = true AND \"isListed\" = true ORDER BY weight DESC, \"createdAt\" ASC;"

# 3. 设置投资风格标签
echo "=== 开始设置投资风格标签 ==="

# 短线交易类
sudo -u postgres psql msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '短线' WHERE name LIKE '%复盘哥%' AND \"isActive\" = true;"
sudo -u postgres psql msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '短线' WHERE name LIKE '%博弈大师%' AND \"isActive\" = true;"

# 中长线投资类
sudo -u postgres psql msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '中长线' WHERE name LIKE '%私募机构圈%' AND \"isActive\" = true;"
sudo -u postgres psql msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '中长线' WHERE name LIKE '%价值投资%' AND \"isActive\" = true;"

# 盘面分析类
sudo -u postgres psql msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '盘面分析' WHERE name LIKE '%大成路%' AND \"isActive\" = true;"

# 题材热点类
sudo -u postgres psql msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '题材' WHERE (name LIKE '%题材%' OR name LIKE '%热点%') AND \"isActive\" = true;"

# 技术分析类
sudo -u postgres psql msgflow -c "UPDATE \"Channel\" SET \"investmentStyle\" = '技术' WHERE (name LIKE '%技术%' OR name LIKE '%量化%') AND \"isActive\" = true;"

# 4. 验证设置结果
echo "=== 设置完成后的结果 ==="
sudo -u postgres psql msgflow -c "SELECT name, \"investmentStyle\", weight FROM \"Channel\" WHERE \"isActive\" = true AND \"isListed\" = true ORDER BY weight DESC, \"createdAt\" ASC;"

echo "=== 完成！请检查以上结果是否符合预期 ==="
