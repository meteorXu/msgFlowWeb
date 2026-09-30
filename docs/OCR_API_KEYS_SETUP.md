# OCR API Keys 生产环境配置指南

> ⚠️ **警告：** 在执行任何生产环境操作前，请先阅读 [PRODUCTION_INCIDENT_2026-09-30.md](PRODUCTION_INCIDENT_2026-09-30.md)  
> 了解 2026-09-30 的严重事故及操作规范。

## 问题说明

生产环境的 OCR 手动上传功能缺少必要的 API keys 配置：
- `SILICONFLOW_API_KEY`
- `MINIMAX_API_KEY`

这些 keys 存在于本地 `msgflowtrading/.env.local`，但未部署到生产环境。

## 安全配置步骤

### 方案：使用 .env.production 文件（推荐）

```bash
# 1. SSH 登录到生产服务器
ssh root@43.133.197.160

# 2. 进入项目目录
cd /opt/msgflow/msgFlowWeb

# 3. 创建 .env.production 文件（不会被 git 跟踪）
cat > .env.production << 'EOF'
# OCR API Keys
SILICONFLOW_API_KEY=sk-dcliawyrrmhmolseoqijffcjajxpmirqwccophycgjrplgvb
MINIMAX_API_KEY=sk-PhRYYcI7BugbgsikKotT7KN7TB5zdyHcotpSRVu24kLv3IpE
EOF

# 4. 设置文件权限（仅 root 可读写）
chmod 600 .env.production

# 5. 找到 docker-compose.yml 的实际位置
docker inspect msgflow-web --format '{{.Config.Labels.com.docker.compose.project.working_dir}}'

# 6. 编辑 docker-compose.yml，在 msgflow-web service 中添加：
#    env_file:
#      - .env.production
#
#    放在 environment: 之前

# 7. 重启容器
docker-compose up -d msgflow-web

# 8. 验证环境变量已注入（脱敏显示）
docker exec msgflow-web env | grep -E "(SILICONFLOW|MINIMAX)_API_KEY" | sed 's/\(KEY=\).*/\1***/'
```

### 验证成功标准

应该看到：
```
SILICONFLOW_API_KEY=***
MINIMAX_API_KEY=***
```

如果看不到，说明 `env_file` 配置未生效，需要检查 docker-compose.yml 的语法。

## 已部署的代码修复

刚刚推送的 commit `2ef007d` 包含以下修复：

1. **按图片维度聚合** - 同一图片的多次失败合并显示
2. **失败次数统计** - 显示该图片失败了多少次
3. **批量标记已解决** - 上传成功后标记该图片的所有失败事件
4. **修复 updateMany 查询** - 使用 rootImageKey 而非 failedImageKey

这些修复独立于 API keys，但 API keys 配置完成后，手动 OCR 上传功能才能正常工作。

## 下一步

1. 你手动执行上述配置步骤
2. CICD 自动部署代码修复（约 3-5 分钟）
3. 测试 https://www.msgflow.vip/admin/ocr 的手动上传功能

## 注意事项

- `.env.production` 已添加到 `.gitignore`，不会被提交到 git
- 生产环境重新部署时需要保持这个文件
- 如需更换 API keys，只需修改 `.env.production` 并重启容器
