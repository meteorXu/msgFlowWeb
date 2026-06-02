# #7 同区域 PG / Prisma Accelerate 评估报告

**日期**：2026-06-03
**部署**：Vercel + Prisma + db.prisma.io
**作者**：自动评估

---

## 1. 当前部署情况

- **Web**：Vercel（无固定 region 信息，Vercel 自动选择）
- **数据库**：`db.prisma.io`（即 Vercel Postgres，由 Prisma 托管的 connection pool）
- **ORM**：Prisma 5.22.0
- **SSL**：`?sslmode=require`

实际连接串：
```
postgres://<id>:sk_***@db.prisma.io:5432/postgres?sslmode=require
```

**关键观察**：`db.prisma.io` 是 Prisma 维护的 connection pooler，不是直连 Postgres 实例。每次 query 都要经过 pooler 中转。

---

## 2. 实测延迟（生产环境）

通过 5 次连续 curl 测量 Vercel 函数到 DB 的端到端延迟：

| 接口 | 冷启 | 热启 | 备注 |
|------|------|------|------|
| `GET /api/stock/temperature` | 1.35s | 1.33s | 1 次 DB 读 + 异步 Sina 拉取 |
| `GET /api/wordcloud` | 1.92s | 1.57s | 2 次 DB 读（缓存命中） |
| `GET /api/channels` | 2.48s | 1.60s | 1 次 channel.findMany + _count |

**从 Windows 本地到 db.prisma.io**（仅参考，production 不走这条路径）：

| 操作 | median | p95 |
|------|--------|------|
| `channel.count()` | 253ms | 2162ms |
| `message.groupBy` | 252ms | 507ms |
| `message.findMany + imagesList` | 253ms | 510ms |
| `createMany 200 + skipDuplicates` | 1327ms | 1973ms |

---

## 3. 延迟问题分析

Vercel 函数本身的冷启动约 0.3-1s（业界典型）。**DB 查询本身在 Vercel 端到端里占了 1-1.5s**——这是不正常的，预期同 region PG 应该 < 100ms。

可能原因：
1. **Region mismatch**：Vercel 函数执行 region 和 Vercel Postgres region 不一致（Vercel Postgres 早期自动在 us-east-1，但函数可能在 hnd1 / sin1）
2. **Connection pooler 中转**：db.prisma.io 走的是 Prisma 自家 connection pooler，每次 query 多一跳（pooler → actual PG）
3. **TLS 握手 + Auth**：每个新 connection 都要做 SSL handshake、Prisma auth、Token 校验，对池化连接不友好

**业务影响**：
- 用户感受到 dashboard 加载 1-2s（虽然客户端 SWR 缓存能掩盖部分）
- 直播间轮询 10s 一次，每次都重新建立连接，serverless cold start 频次高
- sync createMany 单批 1.3s，10 个 worker 并发实际是同连接串行

---

## 4. 三个选项

### 选项 A：迁移到 Vercel 原生 Postgres（**推荐**）

- **做法**：在 Vercel Dashboard 创建 Postgres，挂在同 region 的 Vercel 项目上
- **延迟预期**：< 50ms（同 region，Vercel 内部网络）
- **成本**：Hobby 免费，Pro $0.3/GB-月存储 + $0.01/小时计算
- **工作量**：1-2 小时（创建实例 + 改连接串 + 跑 prisma migrate）
- **优点**：
  - 延迟直接降 10-30 倍
  - 与 Vercel 生态深度集成（Edge Config / Fluid Compute / Function Logs）
  - 自动 connection pool，serverless friendly
  - 不需要外部账号
- **缺点**：
  - 数据需要 migrate（用 Prisma 导出/导入，约 5GB messages）
  - Vercel Postgres Pro 价格高于 Neon（如果量大的话）

### 选项 B：Prisma Accelerate

- **做法**：在 Prisma Cloud 启用 Accelerate，替换 DATABASE_URL 为 `prisma://accelerate.prisma-data.net`
- **延迟预期**：50-100ms（Accelerate 在多 region 部署，智能路由到最近 PG）
- **成本**：Hobby 免费 30K query/天，Pro $0.40/M query
- **工作量**：2-3 小时（schema 改 + 重新生成 client + 切换连接串）
- **优点**：
  - 内置 connection pool、query cache、edge caching
  - 支持 serverless edge runtime（Deno Deploy / Cloudflare Workers）
  - 实时 metrics + slow query 监控
- **缺点**：
  - 月费随 query 量上涨
  - 多一跳（Prisma cloud 中转）
  - 如果只是 region mismatch 问题，Accelerate 不一定能解决（pooler 本身可能在 us-east）

### 选项 C：Neon / Supabase 同 region PG

- **做法**：用 Neon 或 Supabase 创建 PG 实例，region 选 hnd1 / sin1
- **延迟预期**：30-80ms（Vercel ↔ Neon 跨 region 但比 db.prisma.io 路径短）
- **成本**：Neon free 0.5GB，Pro $19/月起；Supabase free 500MB
- **工作量**：2-4 小时（创建 + 迁移 + 测试）
- **优点**：
  - 第三方专业 PG 服务，分支、time-travel、auto-scaling
  - 价格相对合理
- **缺点**：
  - 多一个外部依赖
  - 同样要走 connection pooler（Neon 自带 / Supabase PgBouncer）

---

## 5. 推荐：**选项 A（Vercel Postgres 原生）**

理由：
1. **延迟降 10-30 倍**：从 1.5s → 50ms，是当前最大瓶颈
2. **零额外成本**：Hobby 免费，Pro 价格合理
3. **零外部依赖**：所有东西在 Vercel 控制台统一管理
4. **serverless 友好**：Vercel 知道 PG 状态，能做更好的 cold start 优化
5. **简单**：相比 Accelerate / Neon，配置最简单

不推荐 B（Accelerate）：
- 当前瓶颈是 region/路径，不是 pool 本身；Accelerate 不解决 region 问题
- 月费上涨风险

不推荐 C（Neon/Supabase）：
- 跨供应商增加调试难度
- 收益不如 A 直观

---

## 6. 迁移步骤（选项 A）

1. Vercel Dashboard → Storage → Create Postgres → 选同 region → 创建
2. 复制新连接串，更新 Vercel 环境变量 `DATABASE_URL`
3. 本地 `prisma migrate deploy` 同步 schema
4. 数据迁移：dump from old → restore to new（messages 表约 5GB，需要约 30min）
5. 验证：跑 measure-latency.js 对比延迟
6. 切流量：把 Vercel 项目的 PG 切换到新实例（操作：删除旧的、promote 新的）
7. 监控一周后删旧实例

预计收益：
- API 响应时间 1.5s → 500ms（提升 3 倍）
- Sync createMany 1.3s → 200ms（提升 6 倍）
- 直播间 polling cold start 频率大幅降低

---

## 7. 不在本次范围内

- Edge Runtime 改造（Next.js Middleware / Edge Functions 直接读 PG）
- Read replica 拆分（dashboard 只读 vs sync 写入）
- Connection pool size 调优（Vercel Postgres 默认 25，可调到 100）
