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
    <div className="min-h-screen flex flex-col bg-background overflow-x-hidden">
      <WatermarkOverlay userLabel={user.name ?? session.user.name ?? session.user.id} userId={session.user.id} />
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
