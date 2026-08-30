import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * /home 路由已废弃，重定向到新的决策驾驶舱
 */
export default async function DashboardPage() {
  redirect("/dashboard");
}
