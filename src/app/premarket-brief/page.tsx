import type { Metadata } from "next";
import { PublicSeoPage } from "@/components/public-seo-page";
import { SITE_NAME, SITE_URL } from "@/lib/site-metadata";

export const metadata: Metadata = {
  title: "A股盘前早知道",
  description: "鲸流盘前早知道聚合隔夜大V策略、题材催化、OCR图片文字、链接资料和开盘风险，形成A股开盘前可复盘的交易情报摘要。",
  alternates: { canonical: `${SITE_URL}/premarket-brief` },
};

export default function PremarketBriefPage() {
  return (
    <PublicSeoPage
      eyebrow={`${SITE_NAME} / Pre-Market Brief`}
      title="A股盘前早知道：把隔夜信号压缩成开盘前情报"
      description="盘前早知道面向A股开盘前的高密度信息处理场景，聚合隔夜频道观点、明日思路、计划、盘前关键词、OCR图片文字和链接资料，帮助用户快速看清题材催化、交易方向、分歧点与风险敞口。"
      primaryHref="/register?next=%2Fbrief%2Ftoday"
      primaryLabel="查看限免盘前早知道"
      secondaryHref="/"
      secondaryLabel="返回首页"
      signals={[
        "覆盖前一交易日18:00至当日09:00的盘前窗口，贴近真实开盘准备节奏。",
        "识别大V合集、明日思路、盘前、计划、明天等关键词，强调全渠道覆盖而不是少数观点摘录。",
        "保留原始信源脉络，方便用户回看消息来源、OCR文本和链接材料。",
      ]}
      features={[
        {
          icon: "clock",
          title: "固定盘前窗口",
          description: "围绕开盘前最关键的信息密度区间组织内容，减少过期观点和无关噪音对交易准备的干扰。",
        },
        {
          icon: "sparkles",
          title: "全渠道观点覆盖",
          description: "不是只提炼三五条结论，而是尽量覆盖每个重要频道对次日行情、题材和风险的判断。",
        },
        {
          icon: "file",
          title: "资料原文优先",
          description: "当大V合集包含docx盘前资料时优先展示文档原文，避免对已整理好的盘前材料进行二次改写。",
        },
      ]}
      sections={[
        {
          title: "先识别盘前材料，再决定是否总结",
          body: "如果窗口内存在大V合集docx，系统优先按文档原文展示；没有docx时，才从全部盘前频道发起聚合和摘要生成。",
        },
        {
          title: "从关键词扩展到整段语义",
          body: "大成路的盘前、小猎豹的明天看法、花月痕的计划、复盘哥的明日思路、大师兄的盘前关键词都会进入候选材料，避免只抓单句造成断章取义。",
        },
        {
          title: "输出可复盘的交易情报",
          body: "内容重点不是喊单，而是整理题材催化、市场分歧、风险提示和渠道观点差异，便于开盘后复盘验证。",
        },
      ]}
      faq={[
        {
          question: "盘前早知道是否等于投资建议？",
          answer: "不是。它是信息聚合和研究摘要，帮助用户提高信息处理效率，不构成任何买卖建议。",
        },
        {
          question: "为什么强调全渠道覆盖？",
          answer: "盘前观点经常分散在多个频道和长文本里，只限制少数核心观点容易漏掉关键渠道，因此系统优先保证覆盖面。",
        },
        {
          question: "图片内容会如何处理？",
          answer: "图片消息进入系统后会异步OCR，识别成功后补充到消息内容和后续摘要材料中。",
        },
        {
          question: "链接资料会如何处理？",
          answer: "可读取的文本资料会作为信源材料；过长或不适合摘要的文档会以原文或链接方式呈现，避免影响阅读体验。",
        },
      ]}
    />
  );
}
