export default function ZhibojianLoadingShell() {
  return (
    <div className="relative flex h-[calc(100vh-4rem)] overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      <aside className="hidden h-full w-80 shrink-0 border-r border-slate-200 bg-white md:flex md:flex-col">
        <div className="border-b border-slate-200 px-5 py-4">
          <div className="h-5 w-28 animate-pulse rounded bg-slate-200" />
          <div className="mt-2 h-3 w-20 animate-pulse rounded bg-slate-100" />
        </div>
        <div className="space-y-3 p-4">
          {Array.from({ length: 7 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 animate-pulse rounded-lg bg-slate-200" />
                <div className="min-w-0 flex-1">
                  <div className="h-4 w-24 animate-pulse rounded bg-slate-200" />
                  <div className="mt-2 h-3 w-36 animate-pulse rounded bg-slate-100" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <div className="h-6 w-36 animate-pulse rounded bg-slate-200" />
          <div className="mt-2 h-3 w-56 animate-pulse rounded bg-slate-100" />
        </div>

        <div className="flex-1 space-y-4 overflow-hidden px-4 py-5 sm:px-6">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className={`max-w-[82%] rounded-2xl border px-4 py-3 ${
                idx % 2 === 0
                  ? "border-slate-200 bg-slate-50"
                  : "ml-auto border-sky-100 bg-sky-50"
              }`}
            >
              <div className="h-4 w-32 animate-pulse rounded bg-slate-200" />
              <div className="mt-3 h-3 w-full animate-pulse rounded bg-slate-100" />
              <div className="mt-2 h-3 w-4/5 animate-pulse rounded bg-slate-100" />
              <div className="mt-2 h-3 w-2/3 animate-pulse rounded bg-slate-100" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
