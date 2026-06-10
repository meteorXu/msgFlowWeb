import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import Header from "@/components/header";
import SiteFooter from "@/components/site-footer";
import { WatermarkOverlay } from "@/components/watermark-overlay";
import { TrackProvider } from "./track-provider";

export default async function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  // Disabled users are kicked out on the next request (jwt is re-checked
  // every 60s in auth.ts). Send them to /disabled which offers sign-out.
  if (session.user.isActive === false) {
    redirect("/disabled");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { points: true, email: true, name: true, isActive: true },
  });

  // Defensive: if the JWT cache missed the disabled flag, the DB read here
  // catches it. Same redirect target.
  if (user && user.isActive === false) {
    redirect("/disabled");
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <WatermarkOverlay userLabel={user?.name ?? session.user.name ?? session.user.id} userId={session.user.id} />
      <Header
        points={user?.points || 0}
        email={user?.email}
        name={user?.name ?? null}
        isVip={session.user.isVip === true}
      />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full">
        <TrackProvider>{children}</TrackProvider>
      </main>
      <SiteFooter />
    </div>
  );
}
