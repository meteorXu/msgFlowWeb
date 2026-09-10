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
如果部署失败需要回滚：

```bash
ssh root@43.133.197.160

cd /opt/msgflow/msgFlowWeb
git log --oneline -10  # 查看最近的提交
git reset --hard <上一个稳定版本的 commit>

export POSTGRES_PASSWORD="$(grep '^POSTGRES_PASSWORD=' /opt/msgflow/msgflowweb.env | cut -d= -f2-)"
cd /opt/msgflow/msgFlowWeb/deploy/debian
docker compose build app
docker compose up -d app
```

## 故障排查

### SSH 连接失败
```
错误: Permission denied (publickey)
解决: 检查 SSH_PRIVATE_KEY secret 是否正确配置
```

### Docker 构建失败
```
错误: docker compose build app 失败
解决: SSH 登录服务器手动检查 Docker 日志
```

### 服务验证失败
```
错误: Service check failed (HTTP 000)
解决: 
1. 检查容器是否正常运行: docker compose ps
2. 查看容器日志: docker compose logs app
3. 检查 nginx 配置
```

## 本地部署脚本

如果需要手动部署，可以使用项目根目录的 `deploy.py`:

```bash
python deploy.py
```

这个脚本会：
- 检查 git 状态
- 推送代码到 GitHub
- SSH 连接到服务器
- 执行部署流程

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

deploy.py                        # 本地手动部署脚本
docs/
└── github-actions-setup.md      # 本文档
```
