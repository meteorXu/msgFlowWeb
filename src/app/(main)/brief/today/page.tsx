/**
 * /brief/today - 早盘一页纸渲染页。
 *
 * 服务端直接读缓存(SystemSettings.brief_yyyymmdd)并渲染 markdown,
 * 避免前端再 round-trip 一次。
 */

import { marked } from "marked";
import { readBriefFromCache, briefKeyForDate } from "@/lib/brief";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Clock, FileText } from "lucide-react";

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

  return (
    <div className="w-full max-w-3xl mx-auto">
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Badge variant="secondary" className="gap-1">
          <Clock className="w-3 h-3" />
          {brief.window.endLabel} 视角
        </Badge>
        <span className="text-xs text-muted-foreground">
          数据窗 {brief.window.startLabel} ~ {brief.window.endLabel}
        </span>
        <span className="text-xs text-muted-foreground">·</span>
        <span className="text-xs text-muted-foreground">
          生成于 {new Date(brief.generatedAt).toLocaleString("zh-CN", { hour12: false })}
        </span>
        <span className="text-xs text-muted-foreground">·</span>
        <span className="text-xs text-muted-foreground">
          {brief.model} · {brief.inputTokens + brief.outputTokens} tokens · ¥{brief.cost.toFixed(4)}
        </span>
      </div>

      <Card>
        <CardContent className="pt-6">
          <div
            className="prose prose-sm md:prose-base max-w-none prose-headings:font-semibold prose-h2:text-lg prose-h2:mt-6 prose-h2:mb-3 prose-h2:border-b prose-h2:pb-1 prose-h2:border-border prose-strong:text-foreground prose-li:my-1"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </CardContent>
      </Card>
    </div>
  );
}
