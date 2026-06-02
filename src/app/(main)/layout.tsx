import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import Header from "@/components/header";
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

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { points: true, email: true },
  });

  return (
    <div className="min-h-screen bg-gray-50">
      <Header points={user?.points || 0} email={user?.email} />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <TrackProvider>{children}</TrackProvider>
      </main>
    </div>
  );
}