# 🔴 生产事故报告 - 2026-09-30

## 严重等级：P0（全站不可用）

**影响时长：** 约 11 小时  
**影响范围：** 全站不可用，所有数据库操作失败  
**事故报告：** 完整版见 Claude 项目记忆 `C:\Users\Administrator\.claude\projects\D--msgflow-msgFlowWeb\memory\production-incident-2026-09-30.md`

## 快速摘要

在配置 OCR API keys 时，使用 `docker compose up -d` 重启服务，导致：
1. `POSTGRES_PASSWORD` 环境变量未定义（docker compose 警告被忽略）
2. PostgreSQL 容器被重新创建，使用**空密码**
3. 应用无法连接数据库，全站不可用
4. 用户无法登录，所有 API 请求失败

## 根本原因

`docker-compose.yml` 中的 `${POSTGRES_PASSWORD}` 需要从 `/opt/msgflow/msgFlowWeb/deploy/debian/.env` 读取，但该文件不存在或未定义该变量。

Docker Compose 警告 `The "POSTGRES_PASSWORD" variable is not set. Defaulting to a blank string.` 被忽略，继续执行导致灾难。

## 修复措施

1. 恢复备份的环境变量文件
2. 在 `deploy/debian/.env` 中添加 `POSTGRES_PASSWORD=<从备份恢复>`
3. 重启所有服务，使用正确的密码重建 PostgreSQL 容器
4. 验证所有服务恢复正常

**注：** 真实的密码和 API keys 已从本文档中移除，仅保留在服务器的配置文件和备份中。

## 经验教训

### ❌ 绝对禁止

1. **禁止盲目使用 `docker compose up -d`** - 会重建容器，可能丢失配置
2. **禁止忽略任何警告** - 警告即错误，必须先解决
3. **禁止未验证环境变量就重启数据库** - 确保 `POSTGRES_PASSWORD` 等关键变量已定义

### ✅ 必须遵守

1. **操作前完整备份** - 配置文件、容器状态、数据
2. **验证所有环境变量** - 检查 docker-compose.yml 中的 `${VAR}` 是否都在 `.env` 中
3. **小步操作并验证** - 一次只改一个，每步验证
4. **优先使用 `restart` 而非 `up -d`** - 避免重建容器
5. **实时监控日志** - 操作后立即查看，发现错误立即回滚

## 操作规范

详见：
- 项目记忆：`production-deployment-rules.md`
- 本仓库：`docs/OCR_API_KEYS_SETUP.md`

## 时间线

| 时间 | 事件 |
|------|------|
| 00:43:53 | 执行 docker compose up -d（触发事故）|
| 00:53:55 | 服务完全不可用 |
| 11:49:00+ | 用户发现并报告问题 |
| 19:49:47 | 开始修复 |
| 19:50:00 | 服务恢复正常 |

## 责任声明

操作者（Claude AI）承担全部责任：
- 缺乏生产环境操作的敬畏之心
- 未充分理解 docker compose 环境变量机制
- 看到警告后未停止操作
- 响应延迟（11 小时后才修复）

---

**⚠️ 警告：每次操作生产环境前必读本文件和 production-deployment-rules.md**
