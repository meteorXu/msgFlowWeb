import { ArrowRight } from "lucide-react";
import Link from "next/link";

import Header from "@/components/header";
import SiteFooter from "@/components/site-footer";
import { WatermarkOverlay } from "@/components/watermark-overlay";
import { getCurrentMainUser } from "@/lib/current-user";
import { TrackProvider } from "./track-provider";

export default async function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { session, user } = await getCurrentMainUser();

  return (
    <div className="min-h-screen flex flex-col bg-gray-50 overflow-x-hidden">
      <WatermarkOverlay userLabel={user.name ?? session.user.name ?? session.user.id} userId={session.user.id} />
      <div className="border-b border-amber-200 bg-[linear-gradient(90deg,#fff8e8_0%,#fff_50%,#f6fbff_100%)]">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-2.5 text-sm sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 text-slate-700">
            <span className="inline-flex h-6 items-center rounded-full border border-amber-200 bg-white px-2.5 text-[11px] font-medium uppercase tracking-[0.18em] text-amber-700">
              New
            </span>
            <span className="truncate">新增工作台入口。</span>
          </div>
          <Link
            href="/workspace"
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-slate-900 transition-colors hover:border-sky-300 hover:text-sky-700"
          >
            打开工作台
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
      <Header
        points={user.points}
        userId={user.id}
        email={user.email}
        name={user.name ?? null}
        avatarPath={user.avatarPath}
        isVip={session.user.isVip === true}
      />
      <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <TrackProvider>{children}</TrackProvider>
      </main>
      <SiteFooter />
    </div>
  );
}
