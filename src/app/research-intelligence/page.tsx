import type { Metadata } from "next";
import { PublicSeoPage } from "@/components/public-seo-page";
import { SITE_NAME, SITE_URL } from "@/lib/site-metadata";

export const metadata: Metadata = {
  title: "机构智库与个股情报档案",
  description:
    "MsgFlow 今日智库聚合买方、卖方、产业链和事件点评信源，把研报与 KOL 买卖、盘前计划、复盘、个人经验分开归类，为个股沉淀可追溯的事实验证链和研究底稿。",
  alternates: { canonical: `${SITE_URL}/research-intelligence` },
};

export default function ResearchIntelligencePage() {
  return (
    <PublicSeoPage
      eyebrow={`${SITE_NAME} / Research Intelligence`}
      title="个股情报档案：把碎片研报沉淀成事实验证链"
      description="今日智库不只做消息聚合。系统会围绕个股名称搜索近 7 天热库与历史归档，把催化、业绩、产业链、机构观点、风险和反证整理成可追溯的事实账本，方便后续盘后验证和长期复盘。"
      primaryHref="/research"
      primaryLabel="进入今日智库"
      secondaryHref="/premarket-brief"
      secondaryLabel="查看盘前早知道"
      signals={[
        "个股页自动沉淀事实账本，每条事实保留来源频道、消息时间、原文链接和证据摘要。",
        "事实状态分为待跟踪、已验证、风险敞口和存在反证，适合跟踪观点是否兑现。",
        "近 7 天热库优先展示，历史归档按需补全，兼顾首屏速度和研究深度。",
        "研报与 KOL 的买卖、盘前计划、复盘、个人经验使用不同分类；研报本身不会因为出现股票名称就自动进入模拟盘。",
      ]}
      features={[
        {
          icon: "file",
          title: "事实验证链",
          description:
            "把一次性搜索结果转成可沉淀的事实卡片，记录观点、来源和证据，后续可继续追加验证材料。",
        },
        {
          icon: "line",
          title: "公司深度底稿",
          description:
            "围绕同一只股票聚合催化、业绩、产业链、机构观点和风险线索，形成可复盘的研究底稿。",
        },
        {
          icon: "search",
          title: "热库 + 归档检索",
          description:
            "先查近期高频内容，必要时再拉取历史归档，避免长周期研究被短期消息淹没。",
        },
      ]}
      sections={[
        {
          title: "先建事实，再看观点",
          body:
            "每条研究线索会先归类成事实卡片，并保留来源和证据。用户看到的不是孤立摘要，而是一条可以被盘中和盘后持续验证的链路。",
        },
        {
          title: "把证据放在结论旁边",
          body:
            "个股档案同时展示事实账本、实时验证链和原始证据时间线。用户可以从结论回到原始消息、OCR 文本或研报链接，减少二次传播误差。",
        },
        {
          title: "为复盘保留状态",
          body:
            "待跟踪、已验证、风险敞口、存在反证这些状态让研究结论可以被复盘，而不是每天重新读一遍零散消息。",
        },
        {
          title: "区分研究观点与交易动作",
          body:
            "卖方资料、转载研报和个人经验保留研究价值，但只有最终确认的买入/卖出信号进入模拟盘，避免把研究对象误当成交动作。",
        },
      ]}
      faq={[
        {
          question: "个股情报档案和普通搜索有什么不同？",
          answer:
            "普通搜索只返回命中的消息。个股情报档案会把命中消息拆成事实卡片，按类别和验证状态组织，并保留证据链。",
        },
        {
          question: "事实状态会自动更新吗？",
          answer:
            "当前版本会在访问个股页或调用事实 API 时自动沉淀近期线索，后续可以继续接入盘后行情和公告验证。",
        },
        {
          question: "是否支持历史资料？",
          answer:
            "支持。首屏优先展示近 7 天热库，历史归档可以按需追加，适合做更长周期的个股复盘。",
        },
        {
          question: "这些内容是否构成投资建议？",
          answer:
            "不构成。系统用于信息整理、证据追踪和研究复盘，不能替代用户自己的风险判断和交易决策。",
        },
      ]}
    />
  );
}
