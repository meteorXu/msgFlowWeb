import type { Metadata } from "next";
import { PublicSeoPage } from "@/components/public-seo-page";
import { SITE_NAME, SITE_URL } from "@/lib/site-metadata";

export const metadata: Metadata = {
  title: "机构智库与卖方研报聚合",
  description: "鲸流今日智库聚合围绕机构信息、机构小密圈、嗅嗅挖金、黑火信息差等研究频道，滚动汇总过去24小时卖方研报和深度事件点评。",
  alternates: { canonical: `${SITE_URL}/research-intelligence` },
};

export default function ResearchIntelligencePage() {
  return (
    <PublicSeoPage
      eyebrow={`${SITE_NAME} / Research Intelligence`}
      title="机构智库：24小时新鲜出炉的一手研报与事件点评"
      description="今日智库聚合面向需要跟踪卖方研报、机构纪要、产业链调研和深度事件点评的用户。系统按过去24小时滚动窗口组织材料，帮助用户从大量研究消息中定位主线、分歧、催化和风险。"
      primaryHref="/register?next=%2Fresearch"
      primaryLabel="进入今日智库"
      secondaryHref="/premarket-brief"
      secondaryLabel="查看盘前早知道"
      signals={[
        "研究频道明确包含机构信息、机构小密圈、嗅嗅挖金、黑火信息差。",
        "聚合窗口固定为过去24小时，适合追踪最新卖方研报和深度事件点评。",
        "支持按个股名称检索智库消息，并兼顾近7天热数据与历史归档扩展。",
      ]}
      features={[
        {
          icon: "file",
          title: "一手卖方研报",
          description: "围绕机构研究、纪要、评级变化和行业观点，沉淀更接近研究端的一手信息。",
        },
        {
          icon: "line",
          title: "深度事件点评",
          description: "对产业政策、公司事件、行业变化和资金关注方向进行归纳，形成可继续追踪的研究线索。",
        },
        {
          icon: "search",
          title: "个股资料检索",
          description: "用户可以围绕股票名称查找智库频道中的相关消息，先展示近期库，历史资料再异步补充。",
        },
      ]}
      sections={[
        {
          title: "按时间窗口组织研究材料",
          body: "系统每小时滚动生成一次今日智库聚合，内容窗口固定为过去24小时，避免摘要随着触发时间漂移。",
        },
        {
          title: "保留信源脉络",
          body: "聚合内容之外，信源脉络回溯帮助用户定位结论来自哪个研究频道、哪条消息或哪份资料。",
        },
        {
          title: "兼顾热数据和历史库",
          body: "近7天消息用于高频查询，过期消息进入历史表，后续可用于更长周期的个股研究和主题复盘。",
        },
      ]}
      faq={[
        {
          question: "今日智库聚合多久刷新一次？",
          answer: "设计目标是每小时生成一次，窗口固定为过去24小时的智库频道消息。",
        },
        {
          question: "智库包含哪些频道？",
          answer: "当前明确包含机构信息、机构小密圈、嗅嗅挖金和黑火信息差四类研究信源。",
        },
        {
          question: "是否支持查询个股研报？",
          answer: "支持围绕个股名称检索智库消息。为了速度，近期数据优先展示，历史数据适合异步追加。",
        },
        {
          question: "为什么部分内容需要登录或权限？",
          answer: "智库材料包含高价值聚合信息，公开页只说明研究方法和覆盖范围，完整内容需要登录或订阅权限。",
        },
      ]}
    />
  );
}
