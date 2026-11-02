import { NewsTimeline } from "@/components/news-timeline";

export const dynamic = "force-dynamic";

export default function NewsPage() {
  return (
    <div className="px-1 py-2 sm:py-4">
      <NewsTimeline />
    </div>
  );
}
