import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function ChannelDebugPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/admin/login");
  }

  try {
    // 计算时间窗口（与 brief-data.ts 中的逻辑相同）
    const now = new Date();
    const bj = new Date(now.getTime() + 8 * 3600000);
    const h = bj.getUTCHours();
    const m = bj.getUTCMinutes();

    let startDate: Date;
    let endDate: Date;

    if (h < 1 || (h === 1 && m < 30)) {
      // 00:00 - 01:29 → 前天 18:00 ~ 今天 00:00
      startDate = new Date(bj);
      startDate.setUTCDate(startDate.getUTCDate() - 2);
      startDate.setUTCHours(10, 0, 0, 0);
      endDate = new Date(bj);
      endDate.setUTCHours(-8, 0, 0, 0);
    } else {
      // 01:30 及之后 → 昨天 18:00 ~ 今天 09:30
      startDate = new Date(bj);
      startDate.setUTCDate(startDate.getUTCDate() - 1);
      startDate.setUTCHours(10, 0, 0, 0);
      endDate = new Date(bj);
      endDate.setUTCHours(1, 30, 0, 0);
    }

    const window = {
      startIso: startDate.toISOString(),
      endIso: endDate.toISOString(),
      startLabel: startDate.toISOString().slice(0, 16).replace('T', ' '),
      endLabel: endDate.toISOString().slice(0, 16).replace('T', ' '),
    };

    // 检查大V合集频道
    const bigVChannels = await prisma.channel.findMany({
      where: {
        OR: [
          { name: { contains: "大V合集" } },
          { name: { contains: "大v合集" } },
          { name: { contains: "大Ｖ合集" } },
        ],
      },
      select: {
        id: true,
        name: true,
        isActive: true,
        isListed: true,
        _count: {
          select: { messages: true },
        },
      },
    });

    // 检查每个大V频道在时间窗口内的消息
    const channelDetails = await Promise.all(
      bigVChannels.map(async (channel) => {
        const messagesInWindow = await prisma.message.count({
          where: {
            channelId: channel.id,
            createdAt: {
              gte: new Date(window.startIso),
              lt: new Date(window.endIso),
            },
          },
        });

        const recentMessages = await prisma.message.findMany({
          where: {
            channelId: channel.id,
            createdAt: {
              gte: new Date(window.startIso),
              lt: new Date(window.endIso),
            },
          },
          select: {
            id: true,
            content: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 5,
        });

        return {
          ...channel,
          messagesInWindow,
          recentMessages,
        };
      })
    );

    // 检查名字匹配逻辑
    const bigVRegex = /大V合集|大v合集|大Ｖ合集/i;

    return (
      <div className="space-y-6 p-6">
        <h1 className="text-2xl font-bold">大V合集频道诊断</h1>

        {/* 时间窗口 */}
        <section className="rounded-lg border bg-white p-4">
          <h2 className="mb-3 text-lg font-semibold">⏰ 时间窗口</h2>
          <div className="space-y-1 text-sm">
            <div><span className="font-medium">开始:</span> {window.startLabel} ({window.startIso})</div>
            <div><span className="font-medium">结束:</span> {window.endLabel} ({window.endIso})</div>
          </div>
        </section>

        {/* 大V频道列表 */}
        <section className="rounded-lg border bg-white p-4">
          <h2 className="mb-3 text-lg font-semibold">📋 大V合集频道列表</h2>
          {bigVChannels.length === 0 ? (
            <div className="text-sm text-red-600">❌ 没有找到匹配"大V合集"的频道</div>
          ) : (
            <div className="text-sm">
              <div className="mb-2 font-medium">找到 {bigVChannels.length} 个频道:</div>
              <div className="space-y-4">
                {channelDetails.map((channel) => {
                  const matches = bigVRegex.test(channel.name);
                  return (
                    <div key={channel.id} className="rounded border bg-gray-50 p-3">
                      <div className="space-y-1">
                        <div><span className="font-medium">名字:</span> {channel.name}</div>
                        <div><span className="font-medium">ID:</span> <code className="rounded bg-gray-200 px-1 text-xs">{channel.id}</code></div>
                        <div><span className="font-medium">匹配正则:</span> {matches ? "✅ 是" : "❌ 否"}</div>
                        <div><span className="font-medium">isActive:</span> {channel.isActive ? "✅ true" : "❌ false"}</div>
                        <div><span className="font-medium">isListed:</span> {channel.isListed ? "✅ true" : "❌ false"}</div>
                        <div><span className="font-medium">消息总数:</span> {channel._count.messages}</div>
                        <div><span className="font-medium">时间窗口内消息:</span> {channel.messagesInWindow}</div>
                      </div>
                      {channel.recentMessages.length > 0 && (
                        <div className="mt-2">
                          <div className="font-medium">最近消息 (前5条):</div>
                          <div className="mt-1 space-y-1">
                            {channel.recentMessages.map((msg) => (
                              <div key={msg.id} className="rounded border bg-white p-2 text-xs">
                                <div className="text-gray-500">{new Date(msg.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</div>
                                <div className="mt-1 line-clamp-2">{msg.content.substring(0, 100)}...</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* 所有活跃频道 */}
        <section className="rounded-lg border bg-white p-4">
          <h2 className="mb-3 text-lg font-semibold">📊 所有活跃频道</h2>
          <div className="text-sm">
            {await (async () => {
              const allActive = await prisma.channel.findMany({
                where: { isActive: true, isListed: true },
                select: { name: true },
                orderBy: { name: "asc" },
              });
              return (
                <div className="space-y-1">
                  <div className="font-medium">共 {allActive.length} 个:</div>
                  <div className="ml-4">
                    {allActive.map((c, idx) => (
                      <div key={idx}>{c.name}</div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>
        </section>
      </div>
    );
  } catch (error) {
    return (
      <div className="space-y-6 p-6">
        <h1 className="text-2xl font-bold text-red-600">❌ 诊断失败</h1>
        <pre className="rounded-lg border bg-red-50 p-4 text-sm">
          {error instanceof Error ? error.message : String(error)}
          {"\n\n"}
          {error instanceof Error && error.stack}
        </pre>
      </div>
    );
  }
}
