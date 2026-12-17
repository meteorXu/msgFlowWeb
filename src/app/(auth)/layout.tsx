import type { Metadata } from "next";
import SiteFooter from "@/components/site-footer";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      {children}
      <SiteFooter />
    </div>
  );
}
