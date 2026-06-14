import Link from "next/link";
import { ArrowRight, CheckCircle2, Clock, FileText, LineChart, Radio, Search, ShieldAlert, Sparkles } from "lucide-react";
import { Brand } from "@/components/brand";
import SiteFooter from "@/components/site-footer";
import { Button } from "@/components/ui/button";
import { SITE_NAME, SITE_URL } from "@/lib/site-metadata";

type IconName = "clock" | "file" | "line" | "radio" | "search" | "sparkles";

const ICONS = {
  clock: Clock,
  file: FileText,
  line: LineChart,
  radio: Radio,
  search: Search,
  sparkles: Sparkles,
} as const;

interface Feature {
  title: string;
  description: string;
  icon: IconName;
}

interface PublicSeoPageProps {
  eyebrow: string;
  title: string;
  description: string;
  primaryHref: string;
  primaryLabel: string;
  secondaryHref?: string;
  secondaryLabel?: string;
  signals: string[];
  features: Feature[];
  sections: {
    title: string;
    body: string;
  }[];
  faq: {
    question: string;
    answer: string;
  }[];
}

export function PublicSeoPage({
  eyebrow,
  title,
  description,
  primaryHref,
  primaryLabel,
  secondaryHref,
  secondaryLabel,
  signals,
  features,
  sections,
  faq,
}: PublicSeoPageProps) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        name: title,
        description,
        isPartOf: {
          "@type": "WebSite",
          name: SITE_NAME,
          url: SITE_URL,
        },
        inLanguage: "zh-CN",
      },
      {
        "@type": "FAQPage",
        inLanguage: "zh-CN",
        mainEntity: faq.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  };

  return (
    <div className="min-h-screen bg-paper text-ink">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <header className="border-b border-ink/10 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Brand href="/" size="md" />
          <nav className="flex items-center gap-2">
            <Link href="/login">
              <Button variant="ghost">登录</Button>
            </Link>
            <Link href="/register">
              <Button>注册</Button>
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="border-b border-ink/10">
          <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[minmax(0,1fr)_360px] lg:px-8 lg:py-20">
            <div className="max-w-3xl">
              <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-[0.24em] text-ft-red">
                {eyebrow}
              </p>
              <h1 className="font-serif-cn text-4xl font-black leading-tight tracking-tight text-ink md:text-6xl">
                {title}
              </h1>
              <p className="mt-6 max-w-2xl text-base leading-8 text-ink-soft md:text-lg">
                {description}
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link href={primaryHref}>
                  <Button size="lg" className="h-11 bg-sky-900 px-6 hover:bg-sky-950">
                    {primaryLabel}
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                {secondaryHref && secondaryLabel ? (
                  <Link href={secondaryHref}>
                    <Button size="lg" variant="outline" className="h-11 px-6">
                      {secondaryLabel}
                    </Button>
                  </Link>
                ) : null}
              </div>
            </div>

            <aside className="border-l-4 border-ink bg-white p-5 shadow-sm">
              <p className="mb-4 font-mono text-[11px] font-semibold uppercase tracking-[0.22em] text-ink-mute">
                Coverage Signals
              </p>
              <div className="space-y-3">
                {signals.map((signal) => (
                  <div key={signal} className="flex gap-3 border-b border-dashed border-ink/15 pb-3 last:border-0 last:pb-0">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sky-800" />
                    <p className="text-sm leading-6 text-ink-soft">{signal}</p>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        </section>

        <section className="mx-auto grid max-w-7xl gap-4 px-4 py-10 sm:px-6 md:grid-cols-3 lg:px-8">
          {features.map(({ title: featureTitle, description: featureDescription, icon }) => {
            const Icon = ICONS[icon];
            return (
              <article key={featureTitle} className="border border-ink/10 bg-white p-5">
                <Icon className="mb-5 h-6 w-6 text-sky-800" />
                <h2 className="font-serif-cn text-xl font-bold text-ink">{featureTitle}</h2>
                <p className="mt-3 text-sm leading-7 text-ink-soft">{featureDescription}</p>
              </article>
            );
          })}
        </section>

        <section className="border-y border-ink/10 bg-white">
          <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-[280px_minmax(0,1fr)] lg:px-8">
            <div>
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.24em] text-ft-red">Method</p>
              <h2 className="mt-3 font-serif-cn text-3xl font-black leading-tight">情报如何形成</h2>
            </div>
            <div className="grid gap-5">
              {sections.map((section) => (
                <article key={section.title} className="border-b border-ink/10 pb-5 last:border-0 last:pb-0">
                  <h3 className="font-serif-cn text-xl font-bold">{section.title}</h3>
                  <p className="mt-2 text-sm leading-7 text-ink-soft">{section.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="mb-6 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-ft-red" />
            <h2 className="font-serif-cn text-2xl font-black">常见问题</h2>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {faq.map((item) => (
              <article key={item.question} className="border border-ink/10 bg-white p-5">
                <h3 className="font-serif-cn text-lg font-bold">{item.question}</h3>
                <p className="mt-2 text-sm leading-7 text-ink-soft">{item.answer}</p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
