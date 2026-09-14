# 设置投资风格标签指南

## 快速执行（在生产服务器上）

```bash
# 1. SSH 登录生产服务器
ssh root@101.43.147.171

# 2. 进入项目目录
cd /opt/msgflow/msgFlowWeb

# 3. 上传并执行脚本
# 方式A：直接执行（如果脚本已在服务器上）
bash scripts/migrate-investment-style.sh

# 方式B：从本地上传后执行
# 在本地执行：scp scripts/migrate-investment-style.sh root@101.43.147.171:/opt/msgflow/msgFlowWeb/scripts/
# 然后在服务器执行：bash scripts/migrate-investment-style.sh
```

## 手动执行 SQL（如果需要精细控制）

```bash
# 1. 连接数据库
sudo -u postgres psql msgflow

# 2. 添加列（如果还没有）
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "investmentStyle" TEXT;

# 3. 查看当前频道
SELECT id, name, "investmentStyle" FROM "Channel" WHERE "isActive" = true;

# 4. 手动设置特定频道
UPDATE "Channel" SET "investmentStyle" = '短线' WHERE name = '复盘哥';
UPDATE "Channel" SET "investmentStyle" = '中长线' WHERE name = '私募机构圈';
UPDATE "Channel" SET "investmentStyle" = '盘面分析' WHERE name = '大成路';

# 5. 验证结果
SELECT name, "investmentStyle", weight FROM "Channel" 
WHERE "isActive" = true AND "isListed" = true 
ORDER BY weight DESC;
```

## 投资风格分类建议

- **短线**：复盘哥、博弈大师等侧重日内/短期交易的频道
- **中长线**：私募机构圈、价值投资等侧重长期持有的频道
- **盘面分析**：大成路等提供盘面解读的频道
- **题材**：专注热点题材挖掘的频道
- **技术**：技术分析、量化策略类频道

## 验证效果

设置完成后访问：https://www.msgflow.vip/zhibojian?channelId=<任意频道ID>

应该能在左侧边栏看到投资风格标签。
