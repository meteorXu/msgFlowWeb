import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { excludeNewsRelation } from "@/lib/channel-category";

export const getCurrentSession = cache(async () => auth());

/**
 * 取当前用户,但**不强制登录** —— 未登录返回 null,已停用仍跳 /disabled。
 * 供公开路由(如 7×24 快讯页)使用。
 */
export const getCurrentMainUserOrNull = cache(async () => {
  const session = await getCurrentSession();
  if (!session?.user) {
    return null;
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
    return null;
  }

  if (user.isActive === false) {
    redirect("/disabled");
  }

  return {
    session,
    user,
  };
});

export const getCurrentMainUser = cache(async () => {
  const result = await getCurrentMainUserOrNull();
  if (!result) {
    redirect("/login");
  }
  return result;
});
