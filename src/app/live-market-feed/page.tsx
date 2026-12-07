import type { Metadata } from "next";
import { PublicSeoPage } from "@/components/public-seo-page";
import { SITE_NAME, SITE_URL } from "@/lib/site-metadata";

export const metadata: Metadata = {
  title: "A股直播间消息流与频道订阅",
  description: "海鲸消息流按频道展示A股实时消息、OCR图片文字、链接资料和信号分类，把盘前计划、复盘、买卖、研报与个人经验分开归类，并保留原文证据。",
  alternates: { canonical: `${SITE_URL}/live-market-feed` },
};

export default function LiveMarketFeedPage() {
  return (
    <PublicSeoPage
      eyebrow={`${SITE_NAME} / Live Market Feed`}
      title="直播间消息流：按频道追踪A股信源、OCR和链接资料"
      description="消息流是海鲸的信息入口，按频道展示来自大V、机构、题材和研究信源的消息。系统把文本、图片OCR、链接资料和订阅状态统一入库，并将盘前计划、复盘、买卖、研报、个人经验等类别分开呈现，让用户能沿原文证据追踪消息脉络。"
      primaryHref="/zhibojian"
      primaryLabel="进入直播间"
      secondaryHref="/research-intelligence"
      secondaryLabel="了解机构智库"
      signals={[
        "频道化展示，适合长期跟踪大V、机构、题材和产业链信源。",
        "图片消息先入库，OCR异步补充，避免识别失败阻塞消息展示。",
        "支持订阅、常看频道、未读提示和用户行为分析，方便持续复盘。",
        "信号由规则召回、上下文判断和 LLM 复核共同处理，管理员可对单条消息改判；只有最终确认的买卖信号进入模拟盘。",
      ]}
      features={[
        {
          icon: "radio",
          title: "频道化信息流",
          description: "每个信源以频道方式组织，用户可以围绕自己的研究范围订阅和查看。",
        },
        {
          icon: "sparkles",
          title: "OCR异步补全",
          description: "图片先作为消息进入系统，OCR成功后再补充文本，兼顾入库可靠性和内容完整性。",
        },
        {
          icon: "clock",
          title: "按时间回溯",
          description: "消息按时间顺序展示，便于还原观点出现顺序、催化变化和盘中传播路径。",
        },
        {
          icon: "line",
          title: "分类与模拟盘边界",
          description: "盘前计划、复盘、买卖、研报和个人经验分开归类；模拟盘只消费最终确认的买入/卖出信号。",
        },
      ]}
      sections={[
        {
          title: "先保证消息进入系统",
          body: "采集、推送、DB ingest 和 OCR 解耦后，图片识别失败不会阻断文本消息和原始消息入库。",
        },
        {
          title: "补发和更新分离",
          body: "OCR后文本可以更新数据库，并按需要补发带有[补]标识的内容，避免影响原始采集游标。",
        },
        {
          title: "从用户兴趣反推内容体验",
          body: "后台分析会统计页面停留、点击路径、设备分布和频道兴趣，用于优化展示，而不是直接干预频道权重。",
        },
        {
          title: "分类不是最终成交",
          body: "规则负责召回，LLM 负责否决误判，人工改判最终生效。样本不足的频道只展示数据，不展示虚假排名。",
        },
      ]}
      faq={[
        {
          question: "直播间是否需要登录？",
          answer: "完整直播间需要登录。公开页面只说明功能和信息组织方式，不展示私有频道消息。",
        },
        {
          question: "图片OCR失败会不会丢消息？",
          answer: "不会。消息会先入库，OCR作为异步补充；识别成功后再更新数据库内容。",
        },
        {
          question: "新增频道后如何进入系统？",
          answer: "后台新增频道后，本地日切任务会拉取服务器频道配置，新频道只需推送到Web，不必强制配置Webhook。",
        },
        {
          question: "消息顺序如何保证？",
          answer: "用户侧展示以消息时间为准，OCR补充不应改变原始消息游标和时序。",
        },
      ]}
    />
  );
}
