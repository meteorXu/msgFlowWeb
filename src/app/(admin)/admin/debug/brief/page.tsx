import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { gatherBriefData } from "@/lib/brief-data";
import { generatePremarketChannelSummaries } from "@/lib/brief-channel-premarket";
import { readBriefFromCache, briefKeyForDate } from "@/lib/brief";

export const dynamic = "force-dynamic";

async function testFallbackGeneration(data: Awaited<ReturnType<typeof gatherBriefData>>) {
  try {
    // 测试 fallback 生成（复制 brief.ts 中的逻辑）
    const { callLLM } = await import("@/lib/llm");
    const { buildBriefMessages } = await import("@/lib/brief-prompt");

    const messages = buildBriefMessages(data);
    const promptChars = messages.reduce((sum, message) => sum + message.content.length, 0);

    if (messages.length === 0) {
      return {
        ok: false,
        error: "No messages to build prompt",
        promptChars: 0,
      };
    }

    // 尝试调用 LLM
    const llmRes = await callLLM({
      messages,
      temperature: 0.3,
      maxTokens: 4096,
      timeoutMs: 90_000,
      purpose: "brief_today",
    });

    return {
      ok: llmRes.ok,
      content: llmRes.ok ? llmRes.content : "",
      error: llmRes.ok ? undefined : (llmRes as any).error,
      model: llmRes.model,
      provider: llmRes.provider,
      promptChars,
      messagesCount: messages.length,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    };
  }
}

export default async function BriefDebugPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/admin/login");
  }

  try {
    const key = briefKeyForDate();
    const cachedBrief = await readBriefFromCache(key);

    // 收集数据
    const data = await gatherBriefData();

    // 尝试生成盘前摘要
    const premarketSummaries = await generatePremarketChannelSummaries(data);

    // 统计大V消息按频道分组
    const bigVGrouped = new Map<string, number>();
    for (const msg of data.bigVMessages) {
      bigVGrouped.set(msg.channelName, (bigVGrouped.get(msg.channelName) || 0) + 1);
    }

    // 测试 fallback 生成
    let fallbackTest = null;
    if (premarketSummaries.summaries.length === 0) {
      fallbackTest = await testFallbackGeneration(data);
    }

    return (
      <div className="space-y-6 p-6">
        <h1 className="text-2xl font-bold">Brief 生成调试信息</h1>

        {/* 缓存状态 */}
        <section className="rounded-lg border bg-white p-4">
          <h2 className="mb-3 text-lg font-semibold">📦 Brief 缓存状态</h2>
          <div className="space-y-2 text-sm">
            <div><span className="font-medium">缓存 Key:</span> {key}</div>
            {cachedBrief ? (
              <>
                <div><span className="font-medium">状态:</span> <span className="text-green-600">✅ 已生成</span></div>
                <div><span className="font-medium">生成时间:</span> {cachedBrief.generatedAt}</div>
                <div><span className="font-medium">模式:</span> {cachedBrief.mode}</div>
                <div><span className="font-medium">模型:</span> {cachedBrief.model}</div>
                <div><span className="font-medium">内容长度:</span> {cachedBrief.content.length} 字符</div>
                <div className="mt-2">
                  <span className="font-medium">内容预览:</span>
                  <pre className="mt-1 max-h-40 overflow-auto rounded bg-gray-50 p-2 text-xs">
                    {cachedBrief.content.substring(0, 500)}
                  </pre>
                </div>
              </>
            ) : (
              <div><span className="font-medium">状态:</span> <span className="text-red-600">❌ 未生成</span></div>
            )}
          </div>
        </section>

        {/* 数据收集 */}
        <section className="rounded-lg border bg-white p-4">
          <h2 className="mb-3 text-lg font-semibold">📊 数据收集</h2>
          <div className="space-y-3 text-sm">
            <div>
              <div className="font-medium">时间窗口:</div>
              <div className="ml-4">{data.window.startLabel} ~ {data.window.endLabel}</div>
            </div>
            <div>
              <div className="font-medium">信源频道:</div>
              <div className="ml-4">总数: {data.source.channelCount}</div>
              <div className="ml-4">列表: {data.source.channelNames.join(", ")}</div>
              <div className="ml-4">排除: {data.source.excludedChannelNames.join(", ")}</div>
            </div>
            <div>
              <div className="font-medium">消息数量:</div>
              <div className="ml-4">普通消息: {data.messages.length}</div>
              <div className="ml-4">大V消息: {data.bigVMessages.length}</div>
            </div>
          </div>
        </section>

        {/* 大V频道分布 */}
        <section className="rounded-lg border bg-white p-4">
          <h2 className="mb-3 text-lg font-semibold">📈 大V消息频道分布</h2>
          {bigVGrouped.size > 0 ? (
            <div className="space-y-1 text-sm">
              {Array.from(bigVGrouped.entries()).map(([channel, count]) => (
                <div key={channel} className="flex justify-between">
                  <span>{channel}</span>
                  <span className="font-medium">{count} 条消息</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-sm text-gray-500">⚠️ 没有找到大V频道的消息</div>
          )}
        </section>

        {/* 盘前摘要生成 */}
        <section className="rounded-lg border bg-white p-4">
          <h2 className="mb-3 text-lg font-semibold">🤖 盘前摘要生成</h2>
          <div className="space-y-3 text-sm">
            <div>
              <span className="font-medium">摘要数量:</span> {premarketSummaries.summaries.length}
            </div>
            {premarketSummaries.summaries.length > 0 ? (
              <>
                <div>
                  <div className="font-medium">LLM 使用:</div>
                  <div className="ml-4">模型: {premarketSummaries.model}</div>
                  <div className="ml-4">提供商: {premarketSummaries.provider}</div>
                  <div className="ml-4">输入 tokens: {premarketSummaries.inputTokens}</div>
                  <div className="ml-4">输出 tokens: {premarketSummaries.outputTokens}</div>
                  <div className="ml-4">成本: ${premarketSummaries.cost.toFixed(4)}</div>
                </div>
                <div>
                  <div className="font-medium">生成的摘要:</div>
                  {premarketSummaries.summaries.map((s, idx) => (
                    <div key={idx} className="ml-4 mt-2 rounded border bg-gray-50 p-2">
                      <div className="font-medium">{s.channelName} ({s.messageCount} 条消息)</div>
                      <div className="mt-1 text-xs text-gray-600">
                        摘要长度: {s.summary.length} 字符
                      </div>
                      <pre className="mt-1 max-h-32 overflow-auto text-xs">
                        {s.summary.substring(0, 300)}...
                      </pre>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="text-red-600">⚠️ 没有生成任何频道摘要</div>
            )}
          </div>
        </section>

        {/* Fallback 测试 */}
        {fallbackTest && (
          <section className="rounded-lg border border-blue-200 bg-blue-50 p-4">
            <h2 className="mb-3 text-lg font-semibold">🔧 Fallback LLM 测试</h2>
            <div className="space-y-3 text-sm">
              <div>
                <span className="font-medium">状态:</span>{" "}
                {fallbackTest.ok ? (
                  <span className="text-green-600">✅ 成功</span>
                ) : (
                  <span className="text-red-600">❌ 失败</span>
                )}
              </div>
              {fallbackTest.error && (
                <div>
                  <span className="font-medium">错误:</span>{" "}
                  <span className="text-red-600">{fallbackTest.error}</span>
                </div>
              )}
              {fallbackTest.promptChars !== undefined && (
                <div>
                  <span className="font-medium">Prompt 字符数:</span> {fallbackTest.promptChars}
                </div>
              )}
              {fallbackTest.messagesCount !== undefined && (
                <div>
                  <span className="font-medium">消息数:</span> {fallbackTest.messagesCount}
                </div>
              )}
              {fallbackTest.model && (
                <div>
                  <span className="font-medium">模型:</span> {fallbackTest.model} ({fallbackTest.provider})
                </div>
              )}
              {fallbackTest.content && (
                <div className="mt-2">
                  <span className="font-medium">生成内容预览:</span>
                  <pre className="mt-1 max-h-40 overflow-auto rounded bg-white p-2 text-xs">
                    {fallbackTest.content.substring(0, 500)}
                  </pre>
                </div>
              )}
              {fallbackTest.stack && (
                <div className="mt-2">
                  <span className="font-medium">堆栈跟踪:</span>
                  <pre className="mt-1 max-h-40 overflow-auto rounded bg-white p-2 text-xs">
                    {fallbackTest.stack}
                  </pre>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    );
  } catch (error) {
    return (
      <div className="space-y-6 p-6">
        <h1 className="text-2xl font-bold text-red-600">❌ 调试失败</h1>
        <pre className="rounded-lg border bg-red-50 p-4 text-sm">
          {error instanceof Error ? error.message : String(error)}
          {"\n\n"}
          {error instanceof Error && error.stack}
        </pre>
      </div>
    );
  }
}
