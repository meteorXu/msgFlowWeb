interface WatermarkOverlayProps {
  userLabel?: string | null;
  userId?: string | null;
  mode?: "fixed" | "absolute";
}

function maskEmail(value: string): string {
  const [name, domain] = value.split("@");
  if (!domain) return value;
  const head = name.slice(0, Math.min(3, name.length));
  return `${head}${name.length > 3 ? "***" : ""}@${domain}`;
}

function formatDate(): string {
  return new Date().toLocaleDateString("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

export function WatermarkOverlay({ userLabel, userId, mode = "fixed" }: WatermarkOverlayProps) {
  const identity = userLabel?.includes("@") ? maskEmail(userLabel) : userLabel;
  const trace = [identity, userId ? `ID ${userId.slice(-6)}` : null, formatDate()]
    .filter(Boolean)
    .join(" · ");
  const text = `海鲸 Whale · 仅供本人研究 · ${trace || formatDate()}`;
  const marks = Array.from({ length: 42 }, (_, index) => index);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none inset-0 z-[5] overflow-hidden print:opacity-[0.12] ${
        mode === "fixed" ? "fixed" : "absolute"
      }`}
      style={{ opacity: mode === "fixed" ? 0.055 : 0.04 }}
    >
      <div className="grid h-[140vh] w-[140vw] -translate-x-24 -translate-y-24 rotate-[-22deg] grid-cols-3 gap-x-16 gap-y-14 sm:grid-cols-4 lg:grid-cols-6">
        {marks.map((mark) => (
          <div
            key={mark}
            className="select-none whitespace-nowrap text-[11px] font-semibold tracking-[0.24em] text-gray-950"
          >
            {text}
          </div>
        ))}
      </div>
    </div>
  );
}
