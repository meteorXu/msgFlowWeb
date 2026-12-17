# GitHub Actions 自动部署配置指南

## 概述

本项目已配置 GitHub Actions 自动部署 pipeline，当代码推送到 `master` 分支时，会自动部署到生产服务器 `43.133.197.160`。

## 配置步骤

### 1. 生成 SSH 密钥对（如果还没有）

在本地机器上执行：

```bash
ssh-keygen -t rsa -b 4096 -C "github-actions@msgflow" -f ~/.ssh/msgflow_deploy
```

这会生成两个文件：
- `~/.ssh/msgflow_deploy` (私钥)
- `~/.ssh/msgflow_deploy.pub` (公钥)

### 2. 将公钥添加到服务器

```bash
# 复制公钥内容
cat ~/.ssh/msgflow_deploy.pub

# SSH 登录到服务器
ssh root@43.133.197.160

# 将公钥添加到授权文件
echo "公钥内容" >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
```

### 3. 配置 GitHub Secrets

#### 3.1 msgFlowWeb 仓库

访问：`https://github.com/meteorXu/msgFlowWeb/settings/secrets/actions`

添加以下 Secrets：

| Secret Name | Value | 说明 |
|------------|-------|------|
| `SSH_PRIVATE_KEY` | `~/.ssh/msgflow_deploy` 的内容 | SSH 私钥 |
| `SSH_HOST` | `43.133.197.160` | 服务器 IP |
| `SSH_USER` | `root` | SSH 用户名 |

#### 3.2 msgflowtrading 仓库

访问：`https://github.com/meteorXu/msgFlowTrading/settings/secrets/actions`

添加相同的 Secrets（与上面相同）。

### 4. 验证配置

#### 方法 1：推送代码触发
```bash
cd msgFlowWeb
git commit --allow-empty -m "test: 触发 GitHub Actions 部署"
git push origin master
```

#### 方法 2：手动触发
访问 GitHub Actions 页面，点击 "Run workflow" 按钮：
- msgFlowWeb: `https://github.com/meteorXu/msgFlowWeb/actions`
- msgflowtrading: `https://github.com/meteorXu/msgFlowTrading/actions`

### 5. 查看部署日志

1. 访问 GitHub Actions 页面
2. 点击最新的 workflow run
3. 查看各个步骤的执行日志

## Workflow 说明

### msgFlowWeb 部署流程

```
1. Checkout 代码
   ↓
2. 设置 SSH 连接
   ↓
3. SSH 到服务器 → 拉取最新代码
   ↓
4. 设置环境变量（POSTGRES_PASSWORD）
   ↓
5. Docker Compose 重新构建镜像
   ↓
6. 重启应用容器
   ↓
7. 验证服务健康状态
   ↓
8. 部署完成通知
```

### msgflowtrading 部署流程

```
1. Checkout 代码
   ↓
2. 设置 SSH 连接
   ↓
3. SSH 到服务器 → 拉取最新代码
   ↓
4. 验证 Python 脚本语法
   ↓
5. 部署完成通知
```

## 触发条件

### 自动触发
- 推送到 `master` 分支时自动触发

### 手动触发
- 在 GitHub Actions 页面点击 "Run workflow"

## 注意事项

### 安全性
- ✅ SSH 私钥存储在 GitHub Secrets 中，加密保存
- ✅ 不会在日志中显示敏感信息
- ✅ 使用专用的 SSH 密钥，不影响个人密钥

### 服务器状态
- ⚠️ 部署过程中会重启 Docker 容器，预计停服时间 10-15 秒
- ✅ 通过设置 `POSTGRES_PASSWORD` 环境变量避免数据库重建
- ✅ 自动验证部署后的服务健康状态

### 回滚
不要上服务器 `git reset --hard` 或手工重建。回滚同样走 CI：

1. 在 GitHub 上把 `master` 还原到上一个稳定提交（Revert 或新提交），推送；
2. `Deploy Web` 工作流会重新跑门禁、构建、迁移和验收；
3. 只回滚当前运行的版本而不改代码时，在 Actions 页面用 `workflow_dispatch`
   重发对应的 `master` 提交。

`PROJECT_TODO.md` item 47 就是手工 `docker compose up` 把 `DATABASE_URL`
覆盖成空字符串、站点 503 的事故。不要再执行那套命令。

## 故障排查

### SSH 连接失败
```
错误: Permission denied (publickey)
解决: 检查 SSH_PRIVATE_KEY secret 是否正确配置
```

### Docker 构建失败
构建在 GitHub runner 上完成，服务器只负责接收镜像。失败时先看 workflow 日志；
不要 SSH 到服务器重新构建（1.9 GB 主机扛不住 Next.js 构建，item 47）。

### 服务验证失败
```
错误: Service check failed (HTTP 000)
解决:
1. 看 workflow 最后一步的验收输出，它已经采集了 docker compose ps / logs；
2. 确认 `/app/msgflowweb.env` 的 DATABASE_URL 非空且带引号解析正确；
3. 确认 nginx 配置后再重发 workflow，不要手工 docker compose up。
```

## 发布方式（只有一种）

手工部署路径已于 2026-12-17 关闭：`deploy.py` 与 `scripts/deploy.py` 现在
是拒绝执行的存根，退出码为 2。容器内 `DATABASE_URL` 被空字符串覆盖、站点
503 的生产事故就是手工路径造成的，见 `PROJECT_TODO.md` item 47。

发布只走 CI：

```bash
git push origin master
```

`Deploy Web` 工作流会依次执行门禁（typecheck / lint / 业务测试 / schema
校验）、在 runner 上构建镜像、传镜像、迁移、验收。需要重发当前 `master`
时，在 Actions 页面手动触发同一个工作流的 `workflow_dispatch`。

## 相关链接

- [GitHub Actions 文档](https://docs.github.com/en/actions)
- [Docker Compose 文档](https://docs.docker.com/compose/)
- msgFlowWeb Actions: `https://github.com/meteorXu/msgFlowWeb/actions`
- msgflowtrading Actions: `https://github.com/meteorXu/msgFlowTrading/actions`

## 文件清单

```
msgFlowWeb/
├── .github/
│   └── workflows/
│       └── deploy.yml          # GitHub Actions workflow

msgflowtrading/
├── .github/
│   └── workflows/
│       └── deploy.yml          # GitHub Actions workflow

deploy.py                        # 已停用的手工入口（拒绝执行）
docs/
└── github-actions-setup.md      # 本文档
```
