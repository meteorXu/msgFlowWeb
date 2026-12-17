import type { Metadata } from "next";
import Link from "next/link";
import SiteFooter from "@/components/site-footer";
import { AdminNav } from "@/components/admin-nav";
import { ThemeToggle } from "@/components/theme-toggle";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col">
      <header className="bg-paper border-b-2 border-ink sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center gap-2">
            <Link href="/admin/dashboard" className="flex shrink-0 items-baseline gap-2">
              <span className="font-serif-cn text-xl font-black tracking-tight leading-none sm:text-2xl">
                海鲸
              </span>
              <span className="hidden font-mono text-xs uppercase tracking-widest text-ink-mute leading-none sm:inline">
                · 管理台
              </span>
            </Link>
            <ThemeToggle />
            <AdminNav />
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full flex-1">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
