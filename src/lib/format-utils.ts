type DateInput = string | Date;

export function formatZhCnDateTime(value: DateInput, options: Intl.DateTimeFormatOptions = {}): string {
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    ...options,
  });
}

export function formatZhCnDate(value: DateInput, options: Intl.DateTimeFormatOptions = {}): string {
  return new Date(value).toLocaleDateString("zh-CN", {
    timeZone: "Asia/Shanghai",
    ...options,
  });
}

export function formatZhCnTime(value: DateInput, options: Intl.DateTimeFormatOptions = {}): string {
  return new Date(value).toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai",
    ...options,
  });
}

export function formatRelativeZhCn(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = Date.now();
  const diff = now - d.getTime();
  if (diff < 0) return formatZhCnTime(d, { hour: "2-digit", minute: "2-digit" });
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;

  const startOfDay = (t: number) => {
    const x = new Date(t);
    x.setHours(0, 0, 0, 0);
    return x.getTime();
  };
  const today = startOfDay(now);
  const that = startOfDay(d.getTime());
  const dayDiff = Math.round((today - that) / 86_400_000);
  if (dayDiff === 1) {
    return `昨天 ${formatZhCnTime(d, { hour: "2-digit", minute: "2-digit" })}`;
  }
  if (dayDiff < 7) return `${dayDiff} 天前`;

  return formatZhCnDate(d, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
