# OCR 失败问题修复建议

## 1. 修复代理配置（最重要 - 解决40%问题）

### 问题
- 代理服务器 127.0.0.1:7890 不可用
- 导致 SiliconFlow 和其他服务连接失败

### 检查步骤
```bash
# SSH 到服务器
ssh root@43.133.197.160

# 检查代理是否运行
netstat -tlnp | grep 7890

# 检查 msgflowtrading 的代理配置
cat /opt/msgflow/msgflowtrading/.env.local | grep -i proxy
```

### 解决方案
**选项A：修复代理服务**
```bash
# 检查代理服务状态
systemctl status v2ray  # 或其他代理服务名

# 重启代理服务
systemctl restart v2ray
```

**选项B：禁用代理（如果不需要）**
```bash
# 编辑 msgflowtrading 环境变量
cd /opt/msgflow/msgflowtrading
# 注释或删除 HTTP_PROXY, HTTPS_PROXY 配置
```

## 2. 安装 OpenCV（解决长图切分问题）

```bash
# 进入 msgflowtrading 目录
cd /opt/msgflow/msgflowtrading

# 安装 OpenCV
pip3 install opencv-python

# 验证安装
python3 -c "import cv2; print('OpenCV version:', cv2.__version__)"
```

## 3. 优化 Lark 下载超时配置

```python
# 在 msgflowtrading/lark_client.py 或相关文件中
# 增加下载超时时间
DOWNLOAD_TIMEOUT = 60  # 从 30s 增加到 60s
```

## 4. 添加重试机制优化

### 当前问题
- 部分图片重复失败24次（同一个错误）
- 应该识别并跳过永久性失败

### 建议
```python
# 添加失败次数阈值
MAX_RETRY_ATTEMPTS = 3

# 对于以下错误类型，不要重试：
PERMANENT_ERRORS = [
    'Invalid argument',
    'No module named cv2',
    'HTTP 400',  # 客户端错误
]
```

## 5. 监控和告警

### 添加监控指标
1. **每小时失败率**：超过10%触发告警
2. **代理状态检查**：每5分钟检查一次
3. **重复失败图片**：同一图片失败>3次自动标记跳过

### 实施步骤
```bash
# 添加 cron 任务检查代理
*/5 * * * * curl -s --proxy http://127.0.0.1:7890 https://api.siliconflow.cn || echo "Proxy down" | mail -s "OCR Proxy Alert" admin@example.com
```

## 6. 服务商降级策略

### 当前问题
- AiStudio 失败率最高 (37%)
- SiliconFlow 次之 (28%)

### 建议优先级调整
```
1. MiniMax (15.83% 失败率 - 最稳定)
2. Lark (18.07%)
3. SiliconFlow (27.99%)
4. AiStudio (37.09% - 最不稳定)
```

## 实施优先级

**P0 - 立即修复（解决~40%问题）**
- [ ] 修复代理配置或禁用代理

**P1 - 本周完成（解决~10%问题）**
- [ ] 安装 OpenCV
- [ ] 增加 Lark 下载超时

**P2 - 后续优化**
- [ ] 添加重试阈值
- [ ] 调整服务商优先级
- [ ] 添加监控告警

## 预期效果

修复代理后，OCR 失败率应该从 **1472条** 降低到 **~600条**（减少60%）
