# OCR 上传功能修复 - 生产环境部署指南

## 修复内容

将 msgflowtrading 的 OCR 文本清洗逻辑完整移植到 msgFlowWeb，解决生产环境 OCR 上传功能问题。

### 新增文件
- `src/lib/ocr-text-cleaner.ts` - OCR 文本清洗模块
- 更新 `src/lib/ocr-service.ts` - 集成文本清洗

### 功能对齐
现在 Web 端 OCR 功能已包含：
- ✅ 噪音文本过滤（LLM 前缀、水印文字）
- ✅ 表格格式修复（竖排表转横排）
- ✅ 重复行折叠
- ✅ SiliconFlow + MiniMax 双路由兜底

## 部署步骤

### 1. 确保生产环境变量配置正确

SSH 登录生产服务器：
```bash
ssh root@43.133.197.160
```

检查 `/opt/msgflow/msgflowweb.env` 文件中是否包含以下环境变量：
```bash
# SiliconFlow OCR (主路由)
SILICONFLOW_API_KEY=<你的 key>
SILICONFLOW_OCR_ENDPOINT=https://api.siliconflow.cn/v1/ocr
SILICONFLOW_OCR_MODEL=Pro/Qwen/Qwen2-VL-72B-Instruct

# MiniMax OCR (兜底路由)
MINIMAX_API_KEY=<你的 key>
MINIMAX_OCR_ENDPOINT=https://api.minimax.chat/v1/text/ocr
MINIMAX_OCR_MODEL=ocr-01
```

如果缺少，请从 msgflowtrading 的 `.env` 文件中复制相应的 key。

### 2. 拉取最新代码

```bash
cd /opt/msgflow/msgFlowWeb
git pull origin main
```

### 3. 重新构建并部署

```bash
# 停止容器
docker compose -f deploy/debian/docker-compose.yml --env-file /opt/msgflow/msgflowweb.env down

# 重新构建镜像（包含新的 OCR 清洗代码）
docker compose -f deploy/debian/docker-compose.yml --env-file /opt/msgflow/msgflowweb.env build app

# 启动服务
docker compose -f deploy/debian/docker-compose.yml --env-file /opt/msgflow/msgflowweb.env up -d
```

### 4. 验证功能

1. 打开 https://www.msgflow.vip/admin/ocr
2. 找一条 OCR 失败记录
3. 点击"手动上传图片"
4. 选择一张测试图片并点击"上传并 OCR"
5. 应该能看到：
   - OCR 成功处理
   - 返回的文本已经过清洗（没有 LLM 前缀、水印等噪音）
   - 表格格式正确

### 5. 查看日志（如有问题）

```bash
# 查看 Web 容器日志
docker logs msgflow-web --tail=100 -f

# 查看特定时间段的日志
docker logs msgflow-web --since="2026-09-21T00:00:00"
```

## 关键改进

### Before（旧实现）
- ❌ 依赖 Python OCR 引擎（需要共享目录）
- ❌ 返回原始 OCR 文本（包含噪音）
- ❌ 表格格式可能错乱

### After（新实现）
- ✅ Web 端自包含 OCR 能力
- ✅ 文本清洗逻辑与 trading 完全一致
- ✅ 表格格式自动修复
- ✅ 更简单的部署架构（不需要共享目录）

## 环境变量说明

| 变量名 | 说明 | 示例值 |
|--------|------|--------|
| SILICONFLOW_API_KEY | SiliconFlow API 密钥 | sk-xxx |
| SILICONFLOW_OCR_ENDPOINT | OCR API 端点 | https://api.siliconflow.cn/v1/ocr |
| SILICONFLOW_OCR_MODEL | OCR 模型名称 | Pro/Qwen/Qwen2-VL-72B-Instruct |
| MINIMAX_API_KEY | MiniMax API 密钥 | 从 trading/.env 复制 |
| MINIMAX_OCR_ENDPOINT | MiniMax OCR 端点 | https://api.minimax.chat/v1/text/ocr |
| MINIMAX_OCR_MODEL | MiniMax OCR 模型 | ocr-01 |

## 故障排查

### 问题 1: "API key not configured"
**原因**: 环境变量未设置
**解决**: 检查 `/opt/msgflow/msgflowweb.env` 并确保 API key 已配置

### 问题 2: "OCR 超时"
**原因**: 网络问题或提供商限流
**解决**: 
- 检查服务器网络连接
- 查看是否触发了 API 限流
- 两个提供商都失败才算最终失败

### 问题 3: "Empty OCR result"
**原因**: 
- 图片质量太差
- 图片中确实没有文字
**解决**: 尝试用更清晰的图片测试

## 回滚方案

如果新版本有问题，可以回滚到上一个版本：

```bash
cd /opt/msgflow/msgFlowWeb
git log --oneline -5  # 找到上一个稳定版本的 commit
git checkout <previous-commit>
docker compose -f deploy/debian/docker-compose.yml --env-file /opt/msgflow/msgflowweb.env down
docker compose -f deploy/debian/docker-compose.yml --env-file /opt/msgflow/msgflowweb.env build app
docker compose -f deploy/debian/docker-compose.yml --env-file /opt/msgflow/msgflowweb.env up -d
```

## 提交记录

请部署后提交代码：
```bash
git add -A
git commit -m "feat: 集成 trading OCR 文本清洗逻辑到 Web 端

- 创建 ocr-text-cleaner.ts 移植 Python 清洗代码
- 更新 ocr-service.ts 集成文本清洗
- 修复生产环境 OCR 上传功能
- 噪音过滤、表格修复、重复行折叠全部对齐

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
git push origin main
```
