/**
 * /brief/today - 早盘一页纸渲染页。
 *
 * 设计目标:
 * - 简报风格(克制、清晰、像卖方 morning note),不堆 markdown chrome
 * - 一键复制 → 微信富文本兼容(粘贴后群里可读)
 * - 不显示模型/token/费用(数据来源对客户透明即可)
 */

import { marked } from "marked";
import { readBriefFromCache, briefKeyForDate } from "@/lib/brief";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Clock, FileText, Copy } from "lucide-react";
import CopyButton from "./copy-button";
import { wechatFormat } from "@/lib/wechat-format";

export const dynamic = "force-dynamic";

export default async function BriefTodayPage() {
  const key = briefKeyForDate();
  const brief = await readBriefFromCache(key);

  if (!brief) {
    return (
      <div className="w-full max-w-3xl mx-auto py-12">
        <Card>
          <CardContent className="py-16 text-center text-muted-foreground space-y-3">
            <FileText className="w-10 h-10 mx-auto text-muted-foreground/50" />
            <p className="text-sm">今日早盘一页纸尚未生成</p>
            <p className="text-xs text-muted-foreground/70">
              每天 08:30(Asia/Shanghai)由 cron 自动生成,生成后刷新即可查看
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const html = marked.parse(brief.content, { async: false }) as string;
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
              盘前必看
            </h1>
            <p className="text-xs text-ink-soft mt-1.5 flex items-center gap-1.5">
              <Clock className="w-3 h-3" />
              {brief.window.endLabel} 视角 · 数据窗 {brief.window.startLabel} ~ {brief.window.endLabel}
            </p>
          </div>
          <CopyButton
            text={wechatText}
            label="复制到微信"
            className="self-start"
          />
        </div>
      </header>

      {/* Body — 简报正文 */}
      <article className="bg-white border border-border rounded-md shadow-sm">
        <div className="px-6 sm:px-8 py-7">
          <div
            className="prose prose-sm md:prose-base max-w-none
              prose-headings:font-serif-cn prose-headings:font-bold prose-headings:tracking-tight
              prose-h2:text-base prose-h2:mt-6 prose-h2:mb-2.5 prose-h2:pb-1.5
              prose-h2:border-b prose-h2:border-ink/15
              prose-h3:text-sm prose-h3:mt-4 prose-h3:mb-1.5
              prose-p:my-1.5 prose-p:leading-relaxed
              prose-ul:my-2 prose-ul:pl-5
              prose-li:my-1 prose-li:leading-relaxed
              prose-strong:text-ink prose-strong:font-semibold
              prose-a:text-sky-700 prose-a:no-underline hover:prose-a:underline
              text-ink"
            dangerouslySetInnerHTML={{ __html: html }}
          />

          {/* 简报页脚 — 数据来源 + 风险提示 */}
          <footer className="mt-8 pt-4 border-t border-ink/10">
            <p className="text-[11px] text-ink-mute leading-relaxed">
              <span className="font-semibold">数据来源</span>:海鲸订阅频道聚合(大V合集 + 复盘哥/小猎豹/大成路 标记词 + 词云 + 温度)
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
