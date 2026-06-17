import type { Metadata } from "next";
import { PublicSeoPage } from "@/components/public-seo-page";
import { SITE_NAME, SITE_URL } from "@/lib/site-metadata";

export const metadata: Metadata = {
  title: "A股盘前早知道",
  description:
    "MsgFlow 盘前早知道把隔夜信号、盘前计划和风险点压缩成开盘前可直接复盘的交易情报，并附带盘后待验证清单。",
  alternates: { canonical: `${SITE_URL}/premarket-brief` },
};

export default function PremarketBriefPage() {
  return (
    <PublicSeoPage
      eyebrow={`${SITE_NAME} / Pre-Market Brief`}
      title="A股盘前早知道：把隔夜信号压缩成开盘前情报"
      description="围绕真实开盘窗口组织内容，不只是摘要消息，而是把隔夜观点、题材催化、盘前风险和待验证线索整理成能直接用于盘前复盘的结构化情报。"
      primaryHref="/register?next=%2Fbrief%2Ftoday"
      primaryLabel="查看盘前早知道"
      secondaryHref="/"
      secondaryLabel="返回首页"
      signals={[
        "固定覆盖前一交易日 18:00 到当日 09:30 的盘前窗口，贴近真实开盘准备节奏。",
        "同时保留结论与待验证清单，方便盘后逐条核对观点是否兑现。",
        "大 V 合集、OCR、链接正文和原始消息都进入同一窗口，减少信息断层。",
      ]}
      features={[
        {
          icon: "clock",
          title: "固定盘前窗口",
          description:
            "把内容限定在开盘前最有用的时间段内，减少无关噪音干扰。",
        },
        {
          icon: "sparkles",
          title: "结论 + 待验证",
          description:
            "简报正文之外补一层待验证清单，帮助用户在盘后对照验证核心判断。",
        },
        {
          icon: "file",
          title: "原始证据保留",
          description:
            "保留消息、OCR 和链接正文，用户可以从结论回到原始证据，避免只看二手摘要。",
        },
      ]}
      sections={[
        {
          title: "先识别盘前材料，再决定怎么总结",
          body:
            "如果窗口内存在大 V 合集或 docx，系统优先展示原文和证据链；没有 docx 时，再从全部盘前频道生成聚合摘要。",
        },
        {
          title: "从关键词扩展到整段语义",
          body:
            "盘前、明日、计划、开盘、风险这些高频线索都会进入候选材料，不只截取孤立句子。",
        },
        {
          title: "输出可复盘的交易情报",
          body:
            "页面会同时呈现策略摘要、盘后待验证清单和原始证据，便于开盘后按条验证。",
        },
      ]}
      faq={[
        {
          question: "盘前早知道是否等于投资建议？",
          answer:
            "不是。它是信息聚合和研究摘要，目的是提高盘前信息处理效率，不构成买卖建议。",
        },
        {
          question: "为什么要强调待验证清单？",
          answer:
            "因为盘前结论最容易在开盘后失真。把假设拆成可验证条目，盘后复盘更直接。",
        },
        {
          question: "图片和链接内容如何处理？",
          answer:
            "图片会经过 OCR，链接正文会尽量补充到同一窗口，尽量减少证据缺口。",
        },
        {
          question: "为什么大 V 合集原文优先？",
          answer:
            "合集类材料往往已经包含整理后的盘前观点，优先展示原文能降低二次改写带来的信息损失。",
        },
      ]}
    />
  );
}
