/**
 * 频道名搜索 —— 三个页面共用:
 *   - /zhibojian 左侧栏目
 *   - /channels 频道列表
 *   - /admin/channels 频道管理
 *
 * 设计取舍:纯客户端过滤。
 * 三处的频道列表都已经在内存里(生产约 93 个频道),输入即出结果,
 * 不新增 API、不加数据库索引、不引入请求延迟,也不会给采集/查询链路加压。
 * 匹配逻辑抽到这里,是为了让三处行为完全一致且可单元测试。
 */

/** 归一化:去首尾空白 + 小写。中文名不受大小写影响,英文名大小写不敏感。 */
export function normalizeChannelName(value: string | null | undefined): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

/**
 * 生成一个匹配器。query 为空时永远匹配(即不过滤)。
 *
 * extra 是可选的第二检索字段(各页面传投资风格标签),
 * 这样搜"短线游资"也能命中对应频道,而不只是字面频道名。
 */
export function createChannelNameMatcher(query: string) {
  const needle = normalizeChannelName(query);
  if (!needle) {
    return () => true;
  }
  return (name: string | null | undefined, extra?: string | null) =>
    normalizeChannelName(name).includes(needle) ||
    (extra ? normalizeChannelName(extra).includes(needle) : false);
}
