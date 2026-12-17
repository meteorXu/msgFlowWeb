import { loadStockTemperature } from "@/lib/stock-temperature-service";
import { hithinkGet, hithinkGetCached } from "@/lib/hithink-finance";

/**
 * 盘后复盘 · 行情数据层
 *
 * 数据源(按生产服务器实测可达性选择):
 *   - 腾讯行情 qt.gtimg.cn        → 指数收盘/涨跌/成交额(沪深两市成交额 = 上证 + 深证)
 *   - 东方财富 push2ex            → 涨停池 / 炸板池 / 跌停池(含连板数 lbc、行业 hybk)
 *   - 东方财富 datacenter-web     → 个股主力净流入榜 / 成交额榜
 *   - 新浪(复用 stock_temperature)→ 涨跌家数 / 涨停跌停家数 / 封板率 / 市场温度
 *
 * 说明:
 *   - push2.eastmoney.com 在生产服务器上不可达(502),因此走 push2ex + datacenter-web。
 *   - 每个源独立降级:任一源失败只影响对应板块,整体仍可出报告(报告标记 degraded)。
 */

const TENCENT_QUOTE_URL = "https://qt.gtimg.cn/q=";
const EM_POOL_URL = "https://push2ex.eastmoney.com";
const EM_POOL_UT = "7eea3edcaed734bea9cbfc24409ed989";
/**
 * 东财 clist 的可用域名，按优先级。
 *
 * push2.eastmoney.com 会 **302 跳到 push2delay.eastmoney.com** —— 多一跳，
 * 就多一次可能超时的机会（生产机房网络抖动时这一跳最容易吃掉 15 秒超时，
 * 2026-11-06 的主力净流入榜和成交额榜就因此是空的）。
 * push2delay 直连即可，没有重定向。
 * push2ex 只服务涨停池，不提供 clist 路径。
 */
const EM_CLIST_HOSTS = [
  "https://push2delay.eastmoney.com/api/qt/clist/get",
  "https://push2.eastmoney.com/api/qt/clist/get",
];

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

// ---------------------------------------------------------------- 类型

export interface IndexQuote {
  code: string;
  name: string;
  close: number;
  change: number;
  changePct: number;
  /** 成交额(元) */
  amount: number;
  /** 行情服务器自己的交易日期 YYYY-MM-DD；用来判断这一天到底有没有交易 */
  tradeDate?: string | null;
}

export interface StockRankRow {
  rank: number;
  name: string;
  code: string;
  close: number | null;
  changePct: number | null;
  /** 主力净流入(元) */
  mainNetInflow: number | null;
  /** 成交额(元) */
  turnover: number | null;
}

export interface LimitUpStock {
  code: string;
  name: string;
  /** 连板高度,1 = 首板 */
  height: number;
  industry: string | null;
  changePct: number | null;
}

/**
 * The stocks that were strong at the call auction (the official service).
 *
 * The KOLs trade the auction: "竞价最强的是神州信息", "昨天有的可以加仓做T".
 * Until now nothing could check those claims.
 */
export interface AuctionBenchmarkRow {
  code: string;
  name: string;
  /** 集合竞价涨跌幅(%) */
  auctionPct: number | null;
  /** 短线风向标标签(高开/放量…) */
  tags: string[];
}

/**
 * The structure of the limit ups of the day.
 *
 * The official service answers with the seal rate, the stocks that opened
 * the board and the promotion rate of every board level - the promotion rate
 * is the shortest term mood of the market: how many of yesterday's boards
 * went on.
 */
export interface LimitUpStatistics {
  tradeDate: string | null;
  /** The seal rate (0-1): how many of the touched boards stayed sealed. */
  sealRate: number | null;
  /** The stocks that opened the board (炸板). */
  openStockCount: number | null;
  /** The stocks that sealed the board (涨停). */
  limitUpStockCount: number | null;
  /** The base of the seal rate (the stocks that touched the board). */
  touchedLimitUpStockCount: number | null;
  /** The promotion rate of the boards, weighted by the size of the level. */
  promotionRate: number | null;
  /** The height of the highest board. */
  maxBoardHeight: number | null;
  /** Every board level with its count and its promotion rate. */
  boards: { level: string; count: number; promotionRate: number | null }[];
}

/** One row of the dragon tiger list. */
export interface DragonTigerStockRow {
  code: string;
  name: string;
  /** 当日涨跌幅(%) */
  changePct: number | null;
  /** 龙虎榜净买入(元) */
  netValue: number | null;
  /** 净买入占比(小数) */
  netRate: number | null;
  buyValue: number | null;
  sellValue: number | null;
  /** 涨跌停原因 */
  limitReason: string | null;
  /** 上榜区间天数:1 = 当日榜,3 = 3 日榜 */
  rangeDays: number | null;
  /** 机构净买入(元) */
  orgNetValue: number | null;
  /** 游资合计净买入(元) */
  hotMoneyNetValue: number | null;
}

/** One seat (游资) of the dragon tiger list. */
export interface HotMoneySeat {
  name: string;
  /** 合计净买入(元) */
  netValue: number | null;
  stocks: { code: string; name: string; netValue: number | null }[];
}

export interface MarketSnapshot {
  /** 请求的北京日期 YYYY-MM-DD */
  tradingDay: string;
  /** 行情里实际的交易日期；与 tradingDay 不同说明当天不是交易日(假期/周末/未开盘) */
  actualTradingDay: string | null;
  capturedAt: string;
  indices: IndexQuote[];
  /** 沪深两市成交额(元) */
  marketTurnover: number | null;
  breadth: {
    up: number | null;
    down: number | null;
    flat: number | null;
    total: number | null;
    limitUp: number | null;
    limitDown: number | null;
    brokenLimitUp: number | null;
    /** 封板率,0-1 的比率(与 advanceRatio / upDownRatio 同单位,渲染层再乘 100) */
    sealRate: number | null;
    /** 市场温度 0-100 */
    temperature: number | null;
    advanceRatio: number | null;
  };
  /** 涨停梯队,按连板高度倒序 */
  limitUpGroups: { height: number; count: number; stocks: LimitUpStock[] }[];
  maxLimitHeight: number;
  /** 活跃方向(按涨停家数) */
  activeSectors: { name: string; count: number }[];
  /** 承压方向(按跌停家数) */
  weakSectors: { name: string; count: number }[];
  mainInflowTop: StockRankRow[];
  turnoverTop: StockRankRow[];
  /** 竞价风向标(同花顺官方) */
  auctionBenchmark: AuctionBenchmarkRow[];
  /** 涨停结构与晋级统计(同花顺官方) */
  limitUpStatistics: LimitUpStatistics | null;
  /** 龙虎榜(同花顺官方) */
  dragonTiger: DragonTigerStockRow[];
  /** 龙虎榜里的游资席位(同花顺官方) */
  hotMoneySeats: HotMoneySeat[];
  /** 实际成功的数据源 */
  sources: string[];
  /** 是否存在降级(某个源失败) */
  degraded: boolean;
}

// ---------------------------------------------------------------- 工具

function beijingDayLabel(d: Date = new Date()): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

async function fetchText(url: string, referer?: string, timeoutMs = 15_000): Promise<string> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      ...(referer ? { Referer: referer } : {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/**
 * 取原始字节。腾讯行情 qt.gtimg.cn 返回的是 GBK，不是 UTF-8 ——
 * 之前用 res.text()（按 UTF-8 解码），导致"上证指数"变成"��ָ֤��"。
 */
async function fetchBytes(url: string, referer?: string, timeoutMs = 15_000): Promise<Uint8Array> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      ...(referer ? { Referer: referer } : {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** GBK 解码（Node 带 full-icu 时可用；不可用时退回 UTF-8，避免整体失败）。 */
function decodeGbk(bytes: Uint8Array): string {
  try {
    return new TextDecoder("gbk").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * A number that keeps the difference between "zero" and "not there".
 *
 * `num(null)` is 0, because `Number(null)` is 0 - and a missing promotion
 * rate is not a promotion rate of zero.
 */
function optionalNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  return num(v);
}

/**
 * 封板率 = 涨停 / (涨停 + 炸板)。
 *
 * 返回 0-1 的比率(不是百分数)—— 渲染层统一乘 100。
 * 这个单位必须和同对象的 advanceRatio / upDownRatio 一致:
 * 之前这里存百分数、渲染层又乘 100,页面上就出现了 5850% / 10000%。
 */
export function computeSealRate(
  limitUpCount: number,
  brokenCount: number,
): number | null {
  const attempts = limitUpCount + brokenCount;
  if (attempts <= 0) return null;
  return limitUpCount / attempts;
}

// ---------------------------------------------------------------- 指数(腾讯)

const INDEX_SPECS = [
  { code: "sh000001", key: "000001" },
  { code: "sz399001", key: "399001" },
  { code: "sz399006", key: "399006" },
  { code: "sh000016", key: "000016" },
  { code: "sh000688", key: "000688" },
  { code: "sh000300", key: "000300" },
];

/**
 * 腾讯行情返回形如:
 *   v_sh000001="1~上证指数~000001~3681.47~3648.30~3676.92~433622829~...~20261028161400~33.17~0.91~3684.49~3652.37~..."
 * 下标:1=名称 3=最新价 4=昨收 30=行情时间戳 31=涨跌额 32=涨跌幅% 37=成交额(万元)
 *
 * 下标 30 是关键:它是行情服务器自己的交易时间戳。
 * 用它才能分清「交易日」和「工作日」—— 国庆这种法定假期是工作日但不是交易日,
 * 拿到的行情时间戳仍是上一个交易日,照着它生成复盘就会给假期生成一份
 * 内容其实是上个交易日的报告。
 */
async function fetchIndexQuotes(): Promise<IndexQuote[]> {
  const bytes = await fetchBytes(
    `${TENCENT_QUOTE_URL}${INDEX_SPECS.map((s) => s.code).join(",")}`,
    "https://gu.qq.com/",
  );
  const text = decodeGbk(bytes);
  const out: IndexQuote[] = [];
  for (const spec of INDEX_SPECS) {
    const m = text.match(new RegExp(`v_${spec.code}="([^"]*)"`));
    if (!m) continue;
    const f = m[1].split("~");
    if (f.length < 38) continue;
    const close = num(f[3]);
    const changePct = num(f[32]);
    if (close === null || changePct === null) continue;
    out.push({
      code: spec.key,
      name: f[1] || spec.key,
      close,
      change: num(f[31]) ?? 0,
      changePct,
      amount: (num(f[37]) ?? 0) * 10_000, // 万元 → 元
      tradeDate: parseQuoteDate(f[30]),
    });
  }
  if (out.length === 0) throw new Error("tencent_index_empty");
  return out;
}

/**
 * 行情接口自带的交易日（YYYY-MM-DD）。
 *
 * 盘中就是当天，开盘前是上一场，休市日也是上一场 ——
 * 这是判断「今天是不是交易日」最权威也最省事的来源：
 * 日线接口只列**已收盘**的日子，盘中它答不了这个问题。
 */
export async function fetchQuoteTradingDay(): Promise<string | null> {
  try {
    const indices = await fetchIndexQuotes();
    return indices.find((i) => i.tradeDate)?.tradeDate ?? null;
  } catch {
    return null;
  }
}

/** 腾讯行情时间戳 "20261028161400" -> "2026-10-28" */
export function parseQuoteDate(raw: string | undefined): string | null {
  if (!raw || raw.length < 8) return null;
  const s = raw.slice(0, 8);
  if (!/^\d{8}$/.test(s)) return null;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

// ---------------------------------------------------------------- 涨停/炸板/跌停池

interface EmPoolRow {
  c?: string;
  n?: string;
  zdp?: number;
  amount?: number;
  lbc?: number;
  fbt?: number;
  zbc?: number;
  hybk?: string;
}

async function fetchPool(kind: "ZT" | "ZB" | "DT", tradingDay: string): Promise<EmPoolRow[]> {
  // 东财只接受 date=YYYYMMDD。传 2026-11-03 会得到 {"rc":102,"data":null}，
  // 池子整个为空 —— 涨停梯队、活跃/承压方向、市场最高板全是空的。
  const date = tradingDay.replace(/-/g, "");
  // 排序字段按池子类型区分:
  //   涨停池 / 炸板池 -> fbt(首次封板时间)
  //   跌停池         -> fund(最后封单资金)。用 fbt 时东财会返回 rc=0 但 pool:[],
  //                   当天明明有十几只跌停(响应里的 tc 字段是真实数量)却取不到,
  //                   于是"承压方向"永远是空的。
  const sort = kind === "DT" ? "fund" : "fbt";
  const url = `${EM_POOL_URL}/getTopic${kind}Pool?ut=${EM_POOL_UT}&dpt=wz.ztzt&Pageindex=0&pagesize=400&sort=${sort}%3Aasc&date=${date}`;
  const text = await fetchText(url, "https://quote.eastmoney.com/");
  const parsed = JSON.parse(text) as { data?: { pool?: EmPoolRow[] } | null };
  const pool = parsed.data?.pool;
  return Array.isArray(pool) ? pool : [];
}

async function fetchLimitPools(tradingDay: string) {
  const [zt, zb, dt] = await Promise.allSettled([
    fetchPool("ZT", tradingDay),
    fetchPool("ZB", tradingDay),
    fetchPool("DT", tradingDay),
  ]);
  const limitUp = zt.status === "fulfilled" ? zt.value : [];
  const broken = zb.status === "fulfilled" ? zb.value : [];
  const limitDown = dt.status === "fulfilled" ? dt.value : [];
  if (zt.status === "rejected" && zb.status === "rejected" && dt.status === "rejected") {
    throw new Error("em_pools_unavailable");
  }
  return { limitUp, broken, limitDown };
}

// ---------------------------------------------------------------- 资金流 / 成交额榜(datacenter-web)

/**
 * 东财榜单接口（clist）。
 *
 * 之前用 datacenter-web 的 RPT_DMSK_TS_STOCKNEW，该报表没有 MAIN_NET_INFLOW
 * 也没有 AMOUNT 列，东财直接回 "MAIN_NET_INFLOW排序列不存在" → 两张表全空。
 * clist 用 fid 指定排序口径：
 *   f62 = 主力净流入，f6 = 成交额
 */
interface EmClistRow {
  f12?: string; // 代码
  f14?: string; // 名称
  f2?: string | number; // 最新价
  f3?: string | number; // 涨跌幅
  f62?: string | number; // 主力净流入
  f6?: string | number; // 成交额
}

async function fetchClistRanking(
  fid: "f62" | "f6",
  fs: string,
  limit = 10,
  fallback?: (limit: number) => Promise<EmClistRow[]>,
  fallbackSource = "fallback",
): Promise<{ rows: EmClistRow[]; source: string }> {
  const query =
    `?pn=1&pz=${limit}&po=1&np=1&fltt=2&invt=2&fid=${fid}` +
    `&fs=${encodeURIComponent(fs)}&fields=f12,f14,f2,f3,f62,f6`;

  let lastError: unknown = null;
  for (const host of EM_CLIST_HOSTS) {
    try {
      // 超时放宽到 25 秒：采集侧负载高的时候东财这一跳本来就慢，
      // 15 秒容易在网络抖动时把整张表判成空。
      const text = await fetchText(`${host}${query}`, "https://quote.eastmoney.com/", 25_000);
      const parsed = JSON.parse(text) as { data?: { diff?: EmClistRow[] } | null };
      const rows = parsed.data?.diff;
      if (Array.isArray(rows) && rows.length > 0) {
        return { rows, source: `eastmoney:clist:${fid}` };
      }
      // 返回了但没有数据：换下一个域名再试，别把空表当成结论。
      lastError = new Error(`empty rows from ${host}`);
    } catch (error) {
      lastError = error;
    }
  }

  // 东财这一跳不通时走备用源（生产机上 push2/push2delay 时通时不通）。
  if (fallback) {
    try {
      const rows = await fallback(limit);
      if (rows.length > 0) return { rows, source: fallbackSource };
      lastError = new Error(`empty rows from ${fallbackSource}`);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("eastmoney clist unavailable");
}

// ---------------------------------------------------------------- 备用行情源

/**
 * 东财的 push2/push2delay 在生产机上时通时不通（2026-11-27 实测：同一时刻
 * 本机 200、生产机 502；过一阵又恢复 200）。榜单不能因此整张空掉，所以：
 *
 *   主力净流入 → 东财 datacenter-web 的资金流数据集 RPT_DMSK_TS_STOCKNEW
 *     datacenter-web 和 push2 是**不同主机**，生产机一直可达；
 *     里面的 PRIME_INFLOW 就是主力净流入，和 clist 的 f62 同口径
 *     （实测同一天中际旭创两边都是 3,769,285,632）。
 *
 *   成交额 → 新浪行情中心的 list API（sort=amount）
 *     量纲和 clist 的 f6 一致（都是元）。
 */
const EM_DC_MONEY_FLOW_URL = "https://datacenter-web.eastmoney.com/api/data/v1/get";
const SINA_LIST_URL =
  "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData";

/** 北交所（4/8/920 开头）不在东财那套 fs 口径里，去掉以免混进榜单。 */
function isNorthExchangeCode(code: string): boolean {
  return /^(4|8|92)/.test(code);
}

interface EmDcMoneyFlowRow {
  SECURITY_CODE?: string;
  SECURITY_NAME_ABBR?: string;
  CLOSE_PRICE?: string | number;
  CHANGE_RATE?: string | number;
  PRIME_INFLOW?: string | number;
  TRADE_DATE?: string;
}

export async function fetchMainInflowFromDatacenter(
  tradingDay: string,
  limit: number,
): Promise<EmClistRow[]> {
  const params = new URLSearchParams({
    reportName: "RPT_DMSK_TS_STOCKNEW",
    columns: "ALL",
    pageSize: String(Math.max(limit * 4, 40)),
    pageNumber: "1",
    filter: `(TRADE_DATE='${tradingDay}')`,
    sortColumns: "PRIME_INFLOW",
    sortTypes: "-1",
    source: "WEB",
    client: "WEB",
  });
  const text = await fetchText(
    `${EM_DC_MONEY_FLOW_URL}?${params.toString()}`,
    "https://data.eastmoney.com/",
    25_000,
  );
  const parsed = JSON.parse(text) as {
    success?: boolean;
    result?: { data?: EmDcMoneyFlowRow[] } | null;
    message?: string;
  };
  const rows = parsed.result?.data;
  if (!parsed.success || !Array.isArray(rows) || rows.length === 0) {
    throw new Error(`datacenter money flow empty: ${parsed.message ?? "no data"}`);
  }
  return rows
    .filter((row) => {
      const code = String(row.SECURITY_CODE ?? "").trim();
      return code.length > 0 && !isNorthExchangeCode(code);
    })
    .slice(0, limit)
    .map((row) => ({
      f12: String(row.SECURITY_CODE ?? "").trim(),
      f14: String(row.SECURITY_NAME_ABBR ?? "").trim(),
      f2: row.CLOSE_PRICE,
      f3: row.CHANGE_RATE,
      f62: row.PRIME_INFLOW,
      f6: undefined,
    }));
}

interface SinaListRow {
  symbol?: string;
  code?: string;
  name?: string;
  trade?: string | number;
  changepercent?: string | number;
  amount?: string | number;
}

export async function fetchTurnoverFromSina(limit: number): Promise<EmClistRow[]> {
  const params = new URLSearchParams({
    page: "1",
    num: String(Math.max(limit * 4, 40)),
    sort: "amount",
    asc: "0",
    node: "hs_a",
    symbol: "",
    _s_r_a: "page",
  });
  const text = await fetchText(
    `${SINA_LIST_URL}?${params.toString()}`,
    "https://vip.stock.finance.sina.com.cn/",
    25_000,
  );
  const rows = JSON.parse(text) as SinaListRow[];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("sina list empty");
  }
  return rows
    .filter((row) => {
      const code = String(row.code ?? "").trim();
      return code.length > 0 && !isNorthExchangeCode(code);
    })
    .slice(0, limit)
    .map((row) => ({
      f12: String(row.code ?? "").trim(),
      f14: String(row.name ?? "").trim(),
      f2: row.trade,
      f3: row.changepercent,
      f62: undefined,
      f6: row.amount,
    }));
}

/** 全 A 股（沪主板+深主板+创业板+科创板） */
const EM_FS_ALL_A = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23";

function toRankRows(rows: EmClistRow[]): StockRankRow[] {
  return rows.map((r, i) => ({
    rank: i + 1,
    name: String(r.f14 ?? "").trim(),
    code: String(r.f12 ?? "").trim(),
    close: num(r.f2),
    changePct: num(r.f3),
    mainNetInflow: num(r.f62),
    turnover: num(r.f6),
  }));
}

// ---------------------------------------------------------------- 宽度(复用已持久化的市场温度快照)

async function fetchBreadthFromTemperature() {
  const loaded = await loadStockTemperature();
  if (loaded.kind !== "cached") return null;
  const s = loaded.stored as Record<string, unknown>;
  const up = num(s.upCount);
  const down = num(s.downCount);
  const flat = num(s.flatCount);
  const limitUp = num(s.limitUp);
  const limitDown = num(s.limitDown);
  const broken = num(s.failedLimitUp);
  const temperature = num(s.temperature);
  const total = up !== null && down !== null && flat !== null ? up + down + flat : null;
  return {
    up,
    down,
    flat,
    total,
    limitUp,
    limitDown,
    brokenLimitUp: broken,
    // stock_temperature 的 sealRate 是百分数(0-100),这里换算成比率,与 advanceRatio 对齐
    sealRate: num(s.sealRate) !== null ? num(s.sealRate)! / 100 : null,
    temperature,
    advanceRatio: total && total > 0 && up !== null ? up / total : null,
  };
}

// ---------------------------------------------------------------- 聚合

/**
 * Parse the auction benchmark of the official service.
 *
 * The envelope carries `code == 0` for a success; the rows are the stocks
 * that were strong at the auction with their wind vane tags.
 */
export function parseAuctionBenchmark(payload: unknown): AuctionBenchmarkRow[] {
  // The client already unwrapped the envelope: this is the `data` of the
  // answer, so the rows sit in `item`.
  const items = (payload as { item?: unknown } | null)?.item;
  if (!Array.isArray(items)) return [];
  const rows: AuctionBenchmarkRow[] = [];
  for (const item of items) {
    const row = item as {
      ticker?: unknown;
      name?: unknown;
      auction_pct?: unknown;
      tags?: unknown;
    } | null;
    const code = String(row?.ticker ?? "").trim();
    if (!code) continue;
    rows.push({
      code,
      name: String(row?.name ?? "").trim(),
      auctionPct: num(row?.auction_pct),
      tags: Array.isArray(row?.tags)
        ? row.tags.map((tag) => String(tag).trim()).filter(Boolean)
        : [],
    });
  }
  return rows;
}

/**
 * Parse the limit up statistics of the official service.
 *
 * The promotion rate of a level is only there for the levels that had
 * something to promote (the first board has no previous day), so the rate of
 * the market is the weighted mean of the levels that have one.
 */
export function parseLimitUpStatistics(payload: unknown): LimitUpStatistics | null {
  const data = (payload as {
    trade_date?: unknown;
    seal_rate?: unknown;
    open_stock_count?: unknown;
    limit_up_stock_count?: unknown;
    touched_limit_up_stock_count?: unknown;
    page_boards?: unknown;
    exact_boards?: unknown;
  } | null);
  if (!data) return null;

  const boards: LimitUpStatistics["boards"] = [];
  for (const board of Array.isArray(data.page_boards) ? data.page_boards : []) {
    const row = board as {
      board_level?: unknown;
      stock_count?: unknown;
      promotion_rate?: unknown;
    } | null;
    const level = String(row?.board_level ?? "").trim();
    if (!level) continue;
    boards.push({
      level,
      count: optionalNum(row?.stock_count) ?? 0,
      promotionRate: optionalNum(row?.promotion_rate),
    });
  }

  let weighted = 0;
  let weight = 0;
  for (const board of boards) {
    if (board.promotionRate === null) continue;
    weighted += board.promotionRate * board.count;
    weight += board.count;
  }

  let maxBoardHeight = 0;
  for (const board of Array.isArray(data.exact_boards) ? data.exact_boards : []) {
    const row = board as { board_num?: unknown; stock_count?: unknown } | null;
    const height = optionalNum(row?.board_num) ?? 0;
    if (height > maxBoardHeight) maxBoardHeight = height;
  }

  return {
    tradeDate: data.trade_date ? String(data.trade_date) : null,
    sealRate: optionalNum(data.seal_rate),
    openStockCount: optionalNum(data.open_stock_count),
    limitUpStockCount: optionalNum(data.limit_up_stock_count),
    touchedLimitUpStockCount: optionalNum(data.touched_limit_up_stock_count),
    promotionRate: weight > 0 ? weighted / weight : null,
    maxBoardHeight: maxBoardHeight > 0 ? maxBoardHeight : null,
    boards,
  };
}

/**
 * The limit up statistics of that day.
 *
 * One call a day: the answer is cached by day, and a call that fails is not
 * cached as an empty answer.
 */
export async function fetchLimitUpStatistics(
  tradingDay: string,
): Promise<LimitUpStatistics | null> {
  const payload = await hithinkGetCached<unknown>(
    `hithink:limit-up-statistics:${tradingDay}`,
    24 * 3600,
    "/api/a-share/special-data/limit-up-statistics",
    { date: tradingDay },
  );
  return payload ? parseLimitUpStatistics(payload) : null;
}

/**
 * Parse the dragon tiger list of the official service.
 *
 * Two lists come back: the stocks (with the net buy of the seats, the reason
 * of the limit and the range of the list) and the seats themselves (the
 * 游资, the money that moves).
 */
export function parseDragonTiger(payload: unknown): {
  stocks: DragonTigerStockRow[];
  hotMoney: HotMoneySeat[];
} {
  // The data of the answer: the stocks and the seats sit next to each other.
  const data = payload as {
    stock_items?: unknown;
    hot_money_items?: unknown;
  } | null;
  const stocks: DragonTigerStockRow[] = [];
  for (const item of Array.isArray(data?.stock_items) ? data.stock_items : []) {
    const row = item as Record<string, unknown> | null;
    const code = String(row?.ticker ?? "").trim();
    if (!code) continue;
    const change = num(row?.change);
    stocks.push({
      code,
      name: String(row?.name ?? "").trim(),
      changePct: change === null ? null : change * 100,
      netValue: num(row?.net_value),
      netRate: num(row?.net_rate),
      buyValue: num(row?.buy_value),
      sellValue: num(row?.sell_value),
      limitReason: row?.limit_reason ? String(row.limit_reason).trim() : null,
      rangeDays: num(row?.range_days),
      orgNetValue: num(row?.org_net_value),
      hotMoneyNetValue: num(row?.hot_money_net_value),
    });
  }
  const hotMoney: HotMoneySeat[] = [];
  for (const item of Array.isArray(data?.hot_money_items) ? data.hot_money_items : []) {
    const row = item as {
      name?: unknown;
      buying?: unknown;
      rows?: unknown;
    } | null;
    const name = String(row?.name ?? "").trim();
    if (!name) continue;
    const seatStocks: HotMoneySeat["stocks"] = [];
    for (const stock of Array.isArray(row?.rows) ? row.rows : []) {
      const entry = stock as { ticker?: unknown; name?: unknown; hot_money_item_net_value?: unknown } | null;
      const code = String(entry?.ticker ?? "").trim();
      if (!code) continue;
      seatStocks.push({
        code,
        name: String(entry?.name ?? "").trim(),
        netValue: num(entry?.hot_money_item_net_value),
      });
    }
    hotMoney.push({ name, netValue: num(row?.buying), stocks: seatStocks });
  }
  return { stocks, hotMoney };
}

/** The stocks that were strong at the auction of that day. */
export async function fetchAuctionBenchmark(
  tradingDay: string,
): Promise<AuctionBenchmarkRow[]> {
  const payload = await hithinkGet<unknown>("/api/a-share/auction/short-term-benchmark", {
    date: tradingDay,
  });
  return payload ? parseAuctionBenchmark(payload) : [];
}

/** The dragon tiger list and the seats of that day. */
export async function fetchDragonTiger(tradingDay: string): Promise<{
  stocks: DragonTigerStockRow[];
  hotMoney: HotMoneySeat[];
}> {
  const [all, hotMoney] = await Promise.all([
    hithinkGet<unknown>("/api/a-share/special-data/dragon-tiger-list", {
      date: tradingDay,
      board_type: "all",
    }),
    hithinkGet<unknown>("/api/a-share/special-data/dragon-tiger-list", {
      date: tradingDay,
      board_type: "hot_money",
    }),
  ]);
  const stocks = all ? parseDragonTiger(all).stocks : [];
  const seats = hotMoney ? parseDragonTiger(hotMoney).hotMoney : [];
  return { stocks, hotMoney: seats };
}

export async function fetchMarketSnapshot(
  tradingDay: string = beijingDayLabel(),
): Promise<MarketSnapshot> {
  const sources: string[] = [];
  const degradedFlags: string[] = [];

  const indices = await fetchIndexQuotes()
    .then((v) => {
      sources.push("tencent:index");
      return v;
    })
    .catch(() => {
      degradedFlags.push("index");
      return [] as IndexQuote[];
    });

  const pools = await fetchLimitPools(tradingDay)
    .then((v) => {
      sources.push("eastmoney:pools");
      return v;
    })
    .catch(() => {
      degradedFlags.push("pools");
      return { limitUp: [], broken: [], limitDown: [] } as {
        limitUp: EmPoolRow[];
        broken: EmPoolRow[];
        limitDown: EmPoolRow[];
      };
    });

  // The official service: the stocks that were strong at the call auction and
  // the seats that moved the day. Both are facts about the market that the
  // KOLs talk about every morning and every evening.
  const [auctionBenchmark, limitUpStatistics, dragonTiger] = await Promise.all([
    fetchAuctionBenchmark(tradingDay).catch(() => {
      degradedFlags.push("auction");
      return [] as AuctionBenchmarkRow[];
    }),
    fetchLimitUpStatistics(tradingDay).catch(() => {
      degradedFlags.push("limitUpStatistics");
      return null;
    }),
    fetchDragonTiger(tradingDay).catch(() => {
      degradedFlags.push("dragonTiger");
      return { stocks: [] as DragonTigerStockRow[], hotMoney: [] as HotMoneySeat[] };
    }),
  ]);

  if (auctionBenchmark.length > 0) sources.push("hithink:auction");
  if (limitUpStatistics) sources.push("hithink:limit_up_statistics");
  if (dragonTiger.stocks.length > 0) sources.push("hithink:dragon_tiger");

  const [mainInflowRows, turnoverRows] = await Promise.all([
    fetchClistRanking(
      "f62",
      EM_FS_ALL_A,
      10,
      (limit) => fetchMainInflowFromDatacenter(tradingDay, limit),
      "eastmoney:datacenter:moneyflow",
    )
      .then((v) => {
        sources.push(v.source);
        return v.rows;
      })
      .catch(() => {
        degradedFlags.push("capitalflow");
        return [] as EmClistRow[];
      }),
    fetchClistRanking(
      "f6",
      EM_FS_ALL_A,
      10,
      (limit) => fetchTurnoverFromSina(limit),
      "sina:list:amount",
    )
      .then((v) => {
        sources.push(v.source);
        return v.rows;
      })
      .catch(() => {
        degradedFlags.push("turnover");
        return [] as EmClistRow[];
      }),
  ]);

  const breadth = await fetchBreadthFromTemperature().catch(() => null);
  if (breadth) sources.push("stock_temperature");

  // 涨停梯队
  const byHeight = new Map<number, LimitUpStock[]>();
  for (const row of pools.limitUp) {
    const code = String(row.c ?? "").trim();
    const name = String(row.n ?? "").trim();
    if (!code) continue;
    const height = Math.max(1, Math.round(num(row.lbc) ?? 1));
    const list = byHeight.get(height) ?? [];
    list.push({
      code,
      name,
      height,
      industry: row.hybk ? String(row.hybk) : null,
      changePct: num(row.zdp),
    });
    byHeight.set(height, list);
  }
  const limitUpGroups = [...byHeight.entries()]
    .map(([height, stocks]) => ({
      height,
      count: stocks.length,
      stocks: stocks.sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0)),
    }))
    .sort((a, b) => b.height - a.height);

  // 活跃 / 承压方向(按涨停、跌停家数聚合行业)
  const activeMap = new Map<string, number>();
  for (const row of pools.limitUp) {
    const hy = row.hybk ? String(row.hybk).trim() : "";
    if (!hy) continue;
    activeMap.set(hy, (activeMap.get(hy) ?? 0) + 1);
  }
  const weakMap = new Map<string, number>();
  for (const row of pools.limitDown) {
    const hy = row.hybk ? String(row.hybk).trim() : "";
    if (!hy) continue;
    weakMap.set(hy, (weakMap.get(hy) ?? 0) + 1);
  }
  const toSectorList = (m: Map<string, number>) =>
    [...m.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  // 资金流榜 / 成交额榜
  const mainInflowTop: StockRankRow[] = toRankRows(mainInflowRows).slice(0, 10);
  const turnoverTop: StockRankRow[] = toRankRows(turnoverRows).slice(0, 10);

  // 沪深两市成交额 = 上证 + 深证
  const marketTurnover =
    indices
      .filter((i) => i.code === "000001" || i.code === "399001")
      .reduce((sum, i) => sum + (i.amount || 0), 0) || null;

  return {
    tradingDay,
    // 行情自带的交易日期。请求日与它不一致 = 当天不是交易日
    // （周末、法定假期、或还没开盘），此时不该生成当天的复盘。
    actualTradingDay: indices.find((i) => i.tradeDate)?.tradeDate ?? null,
    capturedAt: new Date().toISOString(),
    indices,
    marketTurnover,
    breadth: {
      up: breadth?.up ?? null,
      down: breadth?.down ?? null,
      flat: breadth?.flat ?? null,
      total: breadth?.total ?? null,
      limitUp: breadth?.limitUp ?? (pools.limitUp.length > 0 ? pools.limitUp.length : null),
      limitDown: breadth?.limitDown ?? (pools.limitDown.length > 0 ? pools.limitDown.length : null),
      brokenLimitUp:
        breadth?.brokenLimitUp ?? (pools.broken.length > 0 ? pools.broken.length : null),
      // 封板率 = 涨停 / (涨停 + 炸板),单位是比率(0-1)。
      // 不能用 stock_temperature 的 sealRate：采集侧把 failed_limit_up 硬编码成 0
      // （新浪收盘快照没有炸板数），所以那个值恒等于 100,不是真实封板率。
      sealRate:
        computeSealRate(pools.limitUp.length, pools.broken.length) ?? breadth?.sealRate ?? null,
      temperature: breadth?.temperature ?? null,
      advanceRatio: breadth?.advanceRatio ?? null,
    },
    limitUpGroups,
    maxLimitHeight: limitUpGroups.length > 0 ? limitUpGroups[0].height : 0,
    activeSectors: toSectorList(activeMap).slice(0, 8),
    weakSectors: toSectorList(weakMap).slice(0, 8),
    mainInflowTop,
    turnoverTop,
    auctionBenchmark: auctionBenchmark ?? [],
    limitUpStatistics: limitUpStatistics ?? null,
    dragonTiger: dragonTiger?.stocks ?? [],
    hotMoneySeats: dragonTiger?.hotMoney ?? [],
    sources,
    degraded: degradedFlags.length > 0,
  };
}
