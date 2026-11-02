import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { excludeNewsRelation } from "@/lib/channel-category";

export const getCurrentSession = cache(async () => auth());

export const getCurrentMainUser = cache(async () => {
  const session = await getCurrentSession();
  if (!session?.user) {
    redirect("/login");
  }

  if (session.user.isActive === false) {
    redirect("/disabled");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      email: true,
      name: true,
      avatarPath: true,
      points: true,
      isActive: true,
      subscriptions: {
        where: {
          OR: [
            { expiresAt: null },
            { expiresAt: { gt: new Date() } },
          ],
          channel: {
            isActive: true,
            isListed: true,
            ...excludeNewsRelation,
          },
        },
        select: {
          channelId: true,
          channel: {
            select: {
              id: true,
              name: true,
              description: true,
              icon: true,
            },
          },
        },
      },
    },
  });

  if (!user) {
    redirect("/login");
  }

  if (user.isActive === false) {
    redirect("/disabled");
  }

  return {
    session,
    user,
  };
});
