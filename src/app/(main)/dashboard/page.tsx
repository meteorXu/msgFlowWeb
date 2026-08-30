import { getCurrentMainUser } from "@/lib/current-user";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import {
  AlertTriangle,
  TrendingUp,
  Activity,
  Star,
  ArrowRight,
  Clock,
  Radio
} from "lucide-react";
import { AnimeAvatar } from "@/components/anime-avatar";

export const dynamic = "force-dynamic";
export const metadata = { title: "决策驾驶舱 · 海鲸" };

// TODO: 后续从 API 获取
const MOCK_RISK_ALERTS = [
  { id: 1, stock: "某科技股", desc: "大股东质押比例达80%", severity: "high" },
  { id: 2, stock: "某新能源", desc: "监管政策收紧信号", severity: "medium" },
  { id: 3, stock: "某消费股", desc: "业绩预告不及预期", severity: "medium" },
];

const MOCK_THEMES = [
  { id: 1, name: "AI算力", catalyst: "政策催化", stocks: ["A股", "B股", "C股"] },
  { id: 2, name: "新能源", catalyst: "订单超预期", stocks: ["D股", "E股"] },
  { id: 3, name: "医药", catalyst: "创新药获批", stocks: ["F股", "G股"] },
];

const MOCK_WATCHLIST = [
  { name: "贵州茅台", code: "600519", hasNewEvents: true },
  { name: "宁德时代", code: "300750", hasNewEvents: false },
  { name: "隆基绿能", code: "601012", hasNewEvents: true },
];

export default async function DashboardPage() {
  const { user } = await getCurrentMainUser();
  const displayName = user.name ? `@${user.name}` : `用户 ${user.id.slice(-6)}`;
  const avatarSeed = user.id;
  const avatarGenderSeed = user.name || user.email || user.id;

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <AnimeAvatar
            seed={avatarSeed}
            genderSeed={avatarGenderSeed}
            lookupKeys={[user.id, user.email, user.name]}
            avatarPath={user.avatarPath}
            size="lg"
            className="rounded-xl"
          />
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">决策驾驶舱</h1>
            <p className="text-sm text-gray-500">{displayName}</p>
          </div>
        </div>
        <Badge variant="secondary" className="px-4 py-2 text-sm font-normal">
          {user.points} 积分
        </Badge>
      </div>

      {/* 价值主张横幅 */}
      <Card className="bg-gradient-to-br from-sky-50 via-white to-emerald-50 p-6 border-sky-200">
        <div className="flex items-center gap-3 mb-2">
          <Activity className="h-5 w-5 text-sky-600" />
          <span className="text-xs font-semibold uppercase tracking-wider text-sky-700">
            投资决策驾驶舱
          </span>
        </div>
        <h2 className="text-lg font-semibold text-gray-900 mb-1">
          把几十个机构群的盘面情报，翻译成你的决策依据
        </h2>
        <p className="text-sm text-gray-600">
          风险在哪 · 机会在哪 · 大佬怎么看
        </p>
      </Card>

      {/* 盘前清单 */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-amber-600" />
            <h2 className="text-lg font-semibold text-gray-900">盘前清单</h2>
            <Badge variant="outline" className="text-xs text-amber-700 border-amber-300">
              08:00 更新
            </Badge>
          </div>
          <Link href="/brief/today" className="text-sm text-sky-600 hover:text-sky-700">
            查看完整早报 →
          </Link>
        </div>

        {/* 风险预警 */}
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="h-4 w-4 text-rose-600" />
            <h3 className="text-sm font-semibold text-gray-900">
              风险预警
              <Badge variant="destructive" className="ml-2 text-xs">
                {MOCK_RISK_ALERTS.length}
              </Badge>
            </h3>
          </div>
          <div className="space-y-2">
            {MOCK_RISK_ALERTS.map((alert) => (
              <div
                key={alert.id}
                className={`flex items-start gap-2 p-3 rounded-lg border ${
                  alert.severity === "high"
                    ? "bg-rose-50 border-rose-200"
                    : "bg-amber-50 border-amber-200"
                }`}
              >
                <div
                  className={`mt-0.5 h-2 w-2 rounded-full flex-shrink-0 ${
                    alert.severity === "high" ? "bg-rose-600" : "bg-amber-600"
                  }`}
                />
                <div className="flex-1 min-w-0">
                  <span className="font-medium text-gray-900">{alert.stock}：</span>
                  <span className="text-gray-700">{alert.desc}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 题材机会 */}
        <div>
          <div className="flex items-center gap-2 mb-3">
            <TrendingUp className="h-4 w-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-gray-900">
              题材机会
              <Badge variant="secondary" className="ml-2 text-xs">
                {MOCK_THEMES.length}
              </Badge>
            </h3>
          </div>
          <div className="space-y-2">
            {MOCK_THEMES.map((theme) => (
              <Link
                key={theme.id}
                href={`/themes/${theme.id}`}
                className="flex items-start gap-2 p-3 rounded-lg border border-gray-200 hover:border-emerald-300 hover:bg-emerald-50/50 transition-colors"
              >
                <TrendingUp className="mt-0.5 h-4 w-4 text-emerald-600 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-semibold text-gray-900">{theme.name}</span>
                    <span className="text-xs text-gray-500">{theme.catalyst}</span>
                  </div>
                  <div className="text-sm text-gray-600">
                    关联股票：{theme.stocks.join("、")}
                  </div>
                </div>
                <ArrowRight className="mt-1 h-4 w-4 text-gray-400 flex-shrink-0" />
              </Link>
            ))}
          </div>
        </div>
      </Card>

      {/* 三栏卡片：市场情绪 / 实时信号 / 我的自选 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* 市场情绪 */}
        <Link
          href="/sentiment"
          className="group block"
        >
          <Card className="p-5 h-full hover:shadow-lg transition-all hover:-translate-y-0.5">
            <div className="flex items-center gap-2 mb-3">
              <Activity className="h-4 w-4 text-sky-600" />
              <h3 className="text-sm font-semibold text-gray-900">市场情绪</h3>
            </div>
            <div className="flex items-baseline gap-2 mb-2">
              <span className="text-3xl font-bold text-sky-600">65</span>
              <span className="text-sm text-gray-500">/100</span>
            </div>
            <p className="text-sm text-gray-600 mb-3">偏谨慎</p>
            <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
              <div className="h-full bg-gradient-to-r from-amber-500 to-sky-500 w-[65%]" />
            </div>
          </Card>
        </Link>

        {/* 实时信号 */}
        <Link
          href="/zhibojian"
          className="group block"
        >
          <Card className="p-5 h-full hover:shadow-lg transition-all hover:-translate-y-0.5">
            <div className="flex items-center gap-2 mb-3">
              <Radio className="h-4 w-4 text-rose-600" />
              <h3 className="text-sm font-semibold text-gray-900">实时信号</h3>
            </div>
            <div className="flex items-baseline gap-2 mb-2">
              <span className="text-3xl font-bold text-rose-600">5</span>
              <span className="text-sm text-gray-500">条新异动</span>
            </div>
            <p className="text-sm text-gray-600">查看全部 →</p>
          </Card>
        </Link>

        {/* 我的自选 */}
        <Link
          href="/tracker"
          className="group block"
        >
          <Card className="p-5 h-full hover:shadow-lg transition-all hover:-translate-y-0.5">
            <div className="flex items-center gap-2 mb-3">
              <Star className="h-4 w-4 text-amber-600" />
              <h3 className="text-sm font-semibold text-gray-900">我的自选</h3>
            </div>
            <div className="space-y-2">
              {MOCK_WATCHLIST.slice(0, 2).map((stock) => (
                <div key={stock.code} className="flex items-center justify-between text-sm">
                  <span className="text-gray-900">{stock.name}</span>
                  {stock.hasNewEvents && (
                    <div className="h-2 w-2 bg-rose-500 rounded-full" />
                  )}
                </div>
              ))}
            </div>
            <p className="text-sm text-gray-600 mt-3">{MOCK_WATCHLIST.length}只持仓</p>
          </Card>
        </Link>
      </div>

      {/* 实时消息流片段 */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <Radio className="h-5 w-5 text-sky-600" />
            <h2 className="text-lg font-semibold text-gray-900">直播间实时消息</h2>
          </div>
          <Link href="/zhibojian" className="text-sm text-sky-600 hover:text-sky-700">
            查看全部 →
          </Link>
        </div>
        <div className="space-y-4">
          <div className="flex gap-3 p-3 rounded-lg border border-gray-200 hover:bg-gray-50">
            <div className="text-2xl">📰</div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-sm font-medium text-gray-900">某机构</span>
                <span className="text-xs text-gray-500">10:15</span>
              </div>
              <p className="text-sm text-gray-700">
                某股分歧加大，注意高位回调风险。短线资金出逃迹象明显...
              </p>
            </div>
          </div>
          <div className="flex gap-3 p-3 rounded-lg border border-gray-200 hover:bg-gray-50">
            <div className="text-2xl">💡</div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-sm font-medium text-gray-900">某KOL</span>
                <span className="text-xs text-gray-500">10:12</span>
              </div>
              <p className="text-sm text-gray-700">
                题材轮动迹象明显，关注低位补涨机会。AI算力板块有资金流入...
              </p>
            </div>
          </div>
        </div>
      </Card>

      {/* 底部免责声明 */}
      <p className="text-center text-xs text-gray-400 pb-4">
        以上均为信息聚合与观点呈现，不构成任何投资建议。市场有风险，决策需独立判断。
      </p>
    </div>
  );
}
