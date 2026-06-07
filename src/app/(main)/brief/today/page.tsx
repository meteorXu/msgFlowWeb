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
import { Card, CardContent } from "@/components/ui/card";
import { Clock, FileText, Sparkles } from "lucide-react";
import CopyButton from "./copy-button";
import SaveImageButton from "./save-image-button";
import GenerateBriefButton from "./generate-brief-button";
import { wechatFormat } from "@/lib/wechat-format";

export const dynamic = "force-dynamic";

export default async function BriefTodayPage() {
  const session = await auth();
  const key = briefKeyForDate();
  const brief = await readBriefFromCache(key);

  if (!brief) {
    return (
      <div className="w-full max-w-3xl mx-auto py-12">
        <Card className="border-dashed">
          <CardContent className="py-16 text-center space-y-5">
            <div className="mx-auto w-14 h-14 rounded-full bg-ink/5 flex items-center justify-center">
              <Sparkles className="w-6 h-6 text-ink/40" />
            </div>
            <div className="space-y-2">
              <p className="text-base font-medium text-foreground">今日盘前早知道尚未生成</p>
              <p className="text-sm text-muted-foreground max-w-sm mx-auto leading-relaxed">
                每天 09:00 自动生成，也可手动生成
              </p>
            </div>
            <div className="flex justify-center pt-2">
              <GenerateBriefButton hasBrief={false} />
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const wechatText = wechatFormat(brief.content);

  return (
    <div className="w-full max-w-3xl mx-auto">
      {/* Header */}
      <header className="mb-6 pb-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              海鲸 · Whale
            </p>
            <h1 className="text-2xl font-bold tracking-tight mt-1">
              盘前早知道
            </h1>
            <p className="text-xs text-muted-foreground mt-1.5 flex items-center gap-1.5">
              <Clock className="w-3 h-3" />
              {brief.window.endLabel} 视角 · 数据窗 {brief.window.startLabel} ~ {brief.window.endLabel}
            </p>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <GenerateBriefButton hasBrief />
            <SaveImageButton targetId="brief-capture" filename={`${key}.png`} />
            <CopyButton
              text={wechatText}
              label="复制到微信"
            />
          </div>
        </div>
      </header>

      {/* Body */}
      <article id="brief-capture" className="bg-white border border-border rounded-lg shadow-sm">
        <div className="px-6 sm:px-8 py-7">
          <div className="whitespace-pre-wrap text-sm md:text-base leading-relaxed">
            {brief.content}
          </div>

          <footer className="mt-8 pt-4 border-t">
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              <span className="font-medium">数据来源</span>:海鲸订阅频道聚合({brief.window.startLabel} ~ {brief.window.endLabel} 窗口,排除黑火信息差/嗅嗅挖金/坦途宏观,叠加词云 + 温度)
            </p>
            <p className="text-[11px] text-muted-foreground leading-relaxed mt-1">
              <span className="font-medium text-red-600">风险提示</span>:股市有风险,入市需谨慎。本简报内容仅供参考,不构成任何投资建议。
            </p>
          </footer>
        </div>
      </article>
    </div>
  );
}
