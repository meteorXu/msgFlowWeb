-- 给 7×24 快讯频道打「新闻」标签。
--
-- 之前这个 SQL 放在仓库根的 migrations/ 目录（游离文件），
-- prisma migrate deploy 只读 prisma/migrations/，所以它从未被执行过 ——
-- 部署会「全绿」，但没有任何频道被标成 news，/news 页面是空的。
--
-- category='news' 的频道:
--   - 走独立的 7×24 快讯入口(/news)
--   - 不出现在直播间(/zhibojian)与策略信源列表
--   - 不计入 KOL 统计口径(大V观点对比 / 简报 / 题材 / 情绪 / 词云 / 问海鲸)
UPDATE "Channel"
SET "category" = 'news'
WHERE id = 'cmv9mib4q00jt2dc2pnmpccow'
  AND "category" IS DISTINCT FROM 'news';
