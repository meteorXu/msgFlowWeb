export interface PremarketValidationItem {
  id: string;
  label: string;
  thesis: string;
  evidenceHint: string;
  horizon: "intraday" | "1d" | "3d";
}

function normalizeBriefText(content: string): string {
  return content.replace(/\r/g, "\n");
}

function detectHorizon(text: string): PremarketValidationItem["horizon"] {
  if (/(盘中|开盘后|上午|早盘|即时)/.test(text)) return "intraday";
  if (/(明日|次日|当天|今天|今日|午后)/.test(text)) return "1d";
  return "3d";
}

function cryptoHash(value: string): string {
  return value
    .split("")
    .reduce((hash, char) => {
      const code = char.charCodeAt(0);
      return ((hash << 5) - hash + code) | 0;
    }, 0)
    .toString(36)
    .replace(/^-/, "n");
}

export function buildPremarketValidationChecklist(content: string): PremarketValidationItem[] {
  const text = normalizeBriefText(content);
  const sections = text.split(/\n## /).map((part, index) => (index === 0 ? part : `## ${part}`));
  const candidates: PremarketValidationItem[] = [];
  const patterns = [
    { label: "开盘强弱", regex: /(?:开盘|盘前|早盘).{0,40}(?:强势|弱势|分歧|承压|超预期|低于预期)/g },
    { label: "板块轮动", regex: /(?:板块|赛道|产业链).{0,50}(?:轮动|扩散|回流|发酵|退潮|接力)/g },
    { label: "催化兑现", regex: /(?:催化|发布|公告|落地|签约|中标).{0,50}(?:兑现|验证|确认|被证伪|延迟)/g },
    { label: "风险验证", regex: /(?:风险|分歧|压力|监管|减持).{0,50}(?:扩大|缓解|升级|消化|发酵)/g },
    { label: "情绪延续", regex: /(?:情绪|热度|承接|抢筹|分歧).{0,50}(?:延续|降温|回落|修复|加强)/g },
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern.regex)?.[0];
    if (!match) continue;
    candidates.push({
      id: cryptoHash(`${pattern.label}:${match}`),
      label: pattern.label,
      thesis: match.slice(0, 90),
      evidenceHint: match.slice(0, 120),
      horizon: detectHorizon(match),
    });
  }

  if (candidates.length > 0) return candidates.slice(0, 6);

  return sections
    .slice(1)
    .flatMap((section) =>
      section
        .split(/\n+/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith("-") || line.startsWith("1.") || line.startsWith("2.")),
    )
    .slice(0, 5)
    .map((line, index) => ({
      id: cryptoHash(`fallback:${index}:${line}`),
      label: "待验证",
      thesis: line.replace(/^[-\d.\s]+/, "").slice(0, 90),
      evidenceHint: line.slice(0, 120),
      horizon: detectHorizon(line),
    }));
}
