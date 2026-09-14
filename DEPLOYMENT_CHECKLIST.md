# 部署清单

## 本次改动包含的功能

### 1. 频道投资风格标签 ⭐
- **数据库变更**: 需要执行 `migrations/add_investment_style.sql`
- **前端展示**: channels页面会显示投资风格标签（如"短线游资"、"中长线价值"等）
- **后端分析**: 使用LLM分析频道历史消息，自动提炼投资风格
- **批量处理**: 运行 `scripts/analyze-channel-styles.js` 初始化所有频道标签

### 2. admin/ocr页面防抖优化 ✅
- **问题**: 输入框每次输入都触发API请求
- **修复**: 添加500ms防抖，减少服务器压力

### 3. 移动端横向滚动修复 ✅
- **问题**: 移动端页面可以左右滑动
- **修复**: 全局添加 `overflow-x: hidden`，并在layout添加约束

### 4. 代码质量改进
- **OCR熔断机制**: 建议调整为30分钟（当前2分钟过短）
- **技术债清理**: 移除未使用的备份文件

---

## 生产部署步骤

### 第一步：执行数据库迁移

```bash
ssh root@43.133.197.160

export POSTGRES_PASSWORD=$(grep '^POSTGRES_PASSWORD=' /opt/msgflow/msgflowweb.env | cut -d= -f2-)

psql -h localhost -U msgflow -d msgflow << 'EOF'
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "investmentStyle" TEXT;
EOF
```

### 第二步：拉取代码并重启

```bash
cd /opt/msgflow/msgFlowWeb
git pull origin master

# 重启Web服务
pm2 restart msgflowweb

# 验证服务状态
pm2 logs msgflowweb --lines 50
```

### 第三步：批量分析频道标签（首次运行）

```bash
cd /opt/msgflow/msgFlowWeb
node scripts/analyze-channel-styles.js
```

预计耗时：约2-3分钟（假设100个频道）

### 第四步：验证

1. 访问 https://www.msgflow.vip/channels 查看标签是否显示
2. 移动端测试：用手机访问，确认不能左右滑动
3. admin/ocr测试：输入框输入时不应该频繁触发请求

---

## 回滚方案

如果出现问题，可以快速回滚：

```bash
# 回滚代码
cd /opt/msgflow/msgFlowWeb
git reset --hard HEAD~1
pm2 restart msgflowweb

# 回滚数据库（可选，不影响现有功能）
psql -h localhost -U msgflow -d msgflow -c 'ALTER TABLE "Channel" DROP COLUMN IF EXISTS "investmentStyle";'
```

---

## 可选：调整OCR熔断时间

建议在 `/opt/msgflow/msgflowtrading/.env.local` 添加：

```bash
OCR_SILICONFLOW_PAUSE_SEC=1800
OCR_SILICONFLOW_429_PAUSE_SEC=1800
```

然后重启OCR进程。

---

## 监控要点

1. **LLM成本**: 每次分析约0.001元，100个频道约0.1元
2. **缓存命中**: 7天内不会重复调用LLM
3. **API性能**: admin/ocr页面查询应该减少90%的请求量
4. **移动端体验**: 用户不应该看到横向滚动条

---

## 技术栈

- 数据库: PostgreSQL
- 前端: Next.js 16 + React 19 + TypeScript
- 后端: Prisma ORM
- LLM: gpt-4o-mini (通过统一的callLLM接口)
- 缓存: Redis (7天TTL)
