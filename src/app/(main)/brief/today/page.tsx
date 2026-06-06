/**
 * /brief/today - 盘前早知道渲染页。
 *
 * 设计目标:
 * - 简报风格(克制、清晰、像卖方 morning note),不堆 markdown chrome
 * - 一键复制 → 微信富文本兼容(粘贴后群里可读)
 * - 不显示模型/token/费用(数据来源对客户透明即可)
 */

import { readBriefFromCache, briefKeyForDate } from "@/lib/brief";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { Card, CardContent } from "@/components/ui/card";
import { Clock, FileText } from "lucide-react";
import CopyButton from "./copy-button";
import SaveImageButton from "./save-image-button";
import GenerateBriefButton from "./generate-brief-button";
import { wechatFormat } from "@/lib/wechat-format";

export const dynamic = "force-dynamic";

export default async function BriefTodayPage() {
  const session = await auth();
  const key = briefKeyForDate();
  const [brief, user] = await Promise.all([
    readBriefFromCache(key),
    session?.user
      ? prisma.user.findUnique({
          where: { id: session.user.id },
          select: { points: true },
        })
      : null,
  ]);
  const points = user?.points ?? 0;

  if (!brief) {
    return (
      <div className="w-full max-w-3xl mx-auto py-12">
        <Card>
          <CardContent className="py-16 text-center text-muted-foreground space-y-4">
            <FileText className="w-10 h-10 mx-auto text-muted-foreground/50" />
            <div className="space-y-1">
              <p className="text-sm text-foreground">今日盘前早知道尚未生成</p>
              <p className="text-xs text-muted-foreground/70">
                每天 09:00(Asia/Shanghai)由 cron 自动生成；也可手动生成，数据窗截止点击时刻
              </p>
            </div>
            <div className="flex justify-center">
              <GenerateBriefButton hasBrief={false} points={points} />
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const wechatText = wechatFormat(brief.content);

  return (
    <div className="w-full max-w-3xl mx-auto">
      {/* Header — 简报 masthead */}
      <header className="mb-6 border-b-2 border-ink pb-4">
        <div className="flex items-baseline justify-between gap-3 flex-wrap">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
              海鲸 · Whale
            </p>
            <h1 className="font-serif-cn text-2xl font-black tracking-tight mt-1">
              盘前早知道
            </h1>
            <p className="text-xs text-ink-soft mt-1.5 flex items-center gap-1.5">
              <Clock className="w-3 h-3" />
              {brief.window.endLabel} 视角 · 数据窗 {brief.window.startLabel} ~ {brief.window.endLabel}
            </p>
          </div>
          <div className="flex items-center gap-2 self-start">
            <GenerateBriefButton hasBrief points={points} />
            <SaveImageButton targetId="brief-capture" filename={`${key}.png`} />
            <CopyButton
              text={wechatText}
              label="复制到微信"
            />
          </div>
        </div>
      </header>

      {/* Body — 简报正文 */}
      <article id="brief-capture" className="bg-white border border-border rounded-md shadow-sm">
        <div className="px-6 sm:px-8 py-7">
          <div className="whitespace-pre-wrap text-sm md:text-base leading-relaxed text-ink">
            {brief.content}
          </div>

          {/* 简报页脚 — 数据来源 + 风险提示 */}
          <footer className="mt-8 pt-4 border-t border-ink/10">
            <p className="text-[11px] text-ink-mute leading-relaxed">
              <span className="font-semibold">数据来源</span>:海鲸订阅频道聚合({brief.window.startLabel} ~ {brief.window.endLabel} 窗口,排除黑火信息差/嗅嗅挖金/坦途宏观,叠加词云 + 温度)
            </p>
            <p className="text-[11px] text-ink-mute leading-relaxed mt-1">
              <span className="font-semibold text-ft-red">风险提示</span>:股市有风险,入市需谨慎。本简报内容仅供参考,不构成任何投资建议。
            </p>
          </footer>
        </div>
      </article>
    </div>
  );
}
