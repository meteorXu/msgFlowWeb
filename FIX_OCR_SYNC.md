# 修复 OCR 失败记录同步问题

## 问题根因

`/admin/ocr` 页面查不到记录的原因：
- Trading 端每小时会将 OCR 失败事件同步到 Web 端数据库
- 同步请求需要 `INGEST_SECRET` 进行身份验证
- **生产环境的 `INGEST_SECRET` 环境变量未配置**
- 导致所有同步请求被拒绝（503/401错误）

## 修复步骤

### 1. SSH 到生产服务器
```bash
ssh root@43.133.197.160
```

### 2. 检查当前环境变量配置
```bash
# 检查 msgflowweb.env
cat /opt/msgflow/msgflowweb.env | grep INGEST_SECRET

# 检查 trading 端的 token
cat /opt/msgflow/msgflowtrading/sync_config.json | grep msgflowweb_ingest_token
```

### 3. 设置 INGEST_SECRET

在 `/opt/msgflow/msgflowweb.env` 文件中添加：
```bash
INGEST_SECRET="f3639f58cf3abb68b5fd963f898fefcefa12c6bb8ebfb92d7ae4b298d2bcd199"
```

完整命令：
```bash
# 备份原文件
cp /opt/msgflow/msgflowweb.env /opt/msgflow/msgflowweb.env.backup

# 添加 INGEST_SECRET（如果不存在）
if ! grep -q "INGEST_SECRET=" /opt/msgflow/msgflowweb.env; then
  echo 'INGEST_SECRET="f3639f58cf3abb68b5fd963f898fefcefa12c6bb8ebfb92d7ae4b298d2bcd199"' >> /opt/msgflow/msgflowweb.env
else
  # 更新现有的空值
  sed -i 's/INGEST_SECRET=""/INGEST_SECRET="f3639f58cf3abb68b5fd963f898fefcefa12c6bb8ebfb92d7ae4b298d2bcd199"/' /opt/msgflow/msgflowweb.env
fi

# 验证
cat /opt/msgflow/msgflowweb.env | grep INGEST_SECRET
```

### 4. 重启 Web 容器
```bash
cd /opt/msgflow/msgFlowWeb/deploy/debian
docker compose restart app

# 查看日志确认启动正常
docker logs msgflow-web --tail=50 -f
```

### 5. 验证修复

#### 方法1: 手动触发同步（推荐）
```bash
# SSH 到服务器，在 msgflowtrading 目录执行
cd /opt/msgflow/msgflowtrading
python3 -c "from ocr_admin_reprocess import sync_logged_ocr_failures; print(sync_logged_ocr_failures())"
```

应该看到类似输出：
```
[admin-reocr] synced failure events sent=XX created=XX skipped=XX
{'created': XX, 'skipped': XX, 'sent': XX}
```

#### 方法2: 等待自动同步
- 同步任务每小时运行一次（整点时刻）
- 等待下一个整点后检查

#### 方法3: 检查数据库
```bash
# 连接数据库查询
docker exec -it msgflow-db psql -U postgres -d msgflow -c "SELECT COUNT(*) FROM \"OcrFailureEvent\";"
```

### 6. 访问页面验证
打开 https://www.msgflow.vip/admin/ocr

应该能看到近期的 OCR 失败记录（timeout、error 状态的）。

## 后续优化建议

1. **增加同步频率**：目前每小时同步一次，可以改为每15分钟
2. **添加监控**：在 Web 端添加同步状态监控
3. **环境变量检查**：在 CI/CD 中添加必需环境变量的验证

## 技术细节

### 同步流程
```
msgflowtrading (Python)
  ↓ 记录失败事件到
logs/ocr_events_*.jsonl
  ↓ 每小时读取并同步到
POST /api/internal/ocr-failures/sync
  ↓ 验证 Bearer token (INGEST_SECRET)
  ↓ 写入数据库
OcrFailureEvent 表
  ↓ 页面查询
GET /api/admin/ocr-failures
  ↓ 显示在
/admin/ocr 页面
```

### 相关文件
- Web端验证：`src/lib/bearer-auth.ts`
- 同步API：`src/app/api/internal/ocr-failures/sync/route.ts`
- 同步逻辑：`msgflowtrading/ocr_admin_reprocess.py`
- 调度入口：`msgflowtrading/msgflowtrading.py` 中的 `run_hourly_admin_ocr_housekeeping()`

### Token来源
Trading端的token定义在：
- `msgflowtrading/sync_config.json` 的 `msgflowweb_ingest_token` 字段
- 或环境变量 `INGEST_SECRET`（fallback）
