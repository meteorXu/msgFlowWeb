import Header from "@/components/header";
import SiteFooter from "@/components/site-footer";
import { getCurrentMainUserOrNull } from "@/lib/current-user";
import { TrackProvider } from "../(main)/track-provider";

/**
 * 公开路由组的布局 —— 允许匿名访问。
 *
 * 为什么要独立于 (main):
 *   (main) 的布局强制登录(未登录 → redirect /login)。7×24 快讯页要对
 *   匿名访客开放,所以放在单独的路由组里,配一个自己的布局。
 *
 *   这样做的关键好处:**公开与否由代码结构决定,而不是由请求内容决定**。
 *   之前那版用一个请求头(x-msgflow-public)来标记公开路由,结果客户端
 *   可以自己伪造这个头 —— 只要 layout 认它,就是整站登录校验的绕过。
 *   分成两个路由组之后,(main) 保持原样、零改动,越权在结构上不可能发生。
 *
 * 已登录的访客依然看到完整的用户菜单(积分、头像、下拉),只是不强制。
 */
export default async function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const authed = await getCurrentMainUserOrNull();
  const session = authed?.session ?? null;
  const user = authed?.user ?? null;

  return (
    <div className="min-h-screen flex flex-col bg-background overflow-x-hidden">
      <Header
        points={user?.points ?? 0}
        userId={user?.id ?? "guest"}
        email={user?.email ?? ""}
        name={user?.name ?? null}
        avatarPath={user?.avatarPath ?? null}
        isVip={session?.user.isVip === true}
        isAnonymous={!user}
      />
      <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <TrackProvider>{children}</TrackProvider>
      </main>
      <SiteFooter />
    </div>
  );
}
