import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import Providers from "@/components/providers";
import { SITE_DESCRIPTION, SITE_KEYWORDS, SITE_NAME, SITE_TITLE, SITE_URL } from "@/lib/site-metadata";
import { CursorGlow } from "@/components/cursor-glow";
import { ClientErrorReporter } from "@/components/client-error-reporter";

const geistSans = localFont({
  src: "./fonts/GeistVF.woff2",
  variable: "--font-geist-sans",
  display: "swap",
  weight: "100 900",
});

const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff2",
  variable: "--font-geist-mono",
  display: "swap",
  weight: "100 900",
});

// Inter Variable Font - 用于数据/正文，减少 55% 体积
const inter = localFont({
  src: "./fonts/InterVariable.ttf",
  variable: "--font-inter",
  display: "swap",
  weight: "100 900",
  preload: true,
});

// Display font for editorial headlines (FT-style).
// Noto Serif SC covers Chinese; Playfair Display covers Latin numbers / brand marks.
const notoSerifSC = localFont({
  src: "./fonts/NotoSerifSCVariable.ttf",
  variable: "--font-serif-cn",
  display: "swap",
  weight: "400 900",
  preload: false,
});

const playfair = localFont({
  src: "./fonts/PlayfairDisplayVariable.ttf",
  variable: "--font-display-latin",
  display: "swap",
  weight: "400 900",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    template: `%s｜${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  keywords: SITE_KEYWORDS,
  applicationName: SITE_NAME,
  authors: [{ name: SITE_NAME, url: SITE_URL }],
  creator: SITE_NAME,
  publisher: SITE_NAME,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "zh_CN",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-snippet": -1,
      "max-image-preview": "large",
      "max-video-preview": -1,
    },
  },
  icons: {
    icon: "/favicon.svg",
    apple: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      className={`${geistSans.variable} ${geistMono.variable} ${inter.variable} ${notoSerifSC.variable} ${playfair.variable} h-full antialiased`}
    >
      <head>
        {/* 暗色模式无闪烁脚本 - 必须在 body 渲染前执行 */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                const saved = localStorage.getItem('theme');
                const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                const theme = saved || (prefersDark ? 'dark' : 'light');
                if (theme === 'dark') document.documentElement.classList.add('dark');
              })();
            `,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <CursorGlow />
        <ClientErrorReporter />
        <Providers>{children}</Providers>
        <Toaster />
      </body>
    </html>
  );
}
