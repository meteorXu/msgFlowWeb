import { ShieldAlert } from "lucide-react";

/**
 * 站级风险合规警示(中国证监会 / 国家网信办对证券信息服务的合规要求)。
 *
 * 必须出现在所有 C 端页面的 footer 位置 — 不论是登录态还是公开页。
 * 文案固定,不要随意改写,以保证合规口径一致。
 */
export default function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer
      role="contentinfo"
      className="mt-auto border-t border-gray-200 bg-white/60 backdrop-blur-sm"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex flex-col items-center text-center gap-1.5">
          <p className="text-sm font-semibold text-rose-700 flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4" />
            股市有风险,入市需谨慎。
          </p>
          <p className="text-xs text-gray-600 leading-relaxed">
            本站所聚合的资讯、数据及观点仅供参考,不构成任何投资建议。
          </p>
          <p className="text-xs text-gray-500 leading-relaxed">
            © {year} 海鲸 · Whale · 用户应独立判断并自担风险。
          </p>
        </div>
      </div>
    </footer>
  );
}
