import type { Metadata } from "next";
import { PublicSeoPage } from "@/components/public-seo-page";
import { SITE_NAME, SITE_URL } from "@/lib/site-metadata";

export const metadata: Metadata = {
  title: "A股直播间消息流与频道订阅",
  description: "鲸流直播间按频道展示A股实时消息、OCR图片文字、链接资料和订阅内容，帮助用户追踪大V、机构、题材和产业链信息流。",
  alternates: { canonical: `${SITE_URL}/live-market-feed` },
};

export default function LiveMarketFeedPage() {
  return (
    <PublicSeoPage
      eyebrow={`${SITE_NAME} / Live Market Feed`}
      title="直播间消息流：按频道追踪A股信源、OCR和链接资料"
      description="直播间是鲸流的信息流入口，按频道展示来自大V、机构、题材和研究信源的消息。系统将文本、图片OCR、链接资料和订阅状态统一入库，让用户在同一页面追踪消息脉络。"
      primaryHref="/register?next=%2Fzhibojian"
      primaryLabel="进入直播间"
      secondaryHref="/research-intelligence"
      secondaryLabel="了解机构智库"
      signals={[
        "频道化展示，适合长期跟踪大V、机构、题材和产业链信源。",
        "图片消息先入库，OCR异步补充，避免识别失败阻塞消息展示。",
        "支持订阅、常看频道、未读提示和用户行为分析，方便持续复盘。",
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
