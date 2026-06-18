import { isAudioUrl } from "@/lib/message-artifacts";
import { appendUniqueOcrText } from "@/lib/text-normalize";

const SOURCE_TEXT_LIMIT = 3_000;
const LINK_TEXT_LIMIT = 1_600;
const OCR_TEXT_LIMIT = 1_200;
const AUDIO_SUMMARY_LIMIT = 1_800;

function clip(value: string | null | undefined, limit: number): string {
  const text = (value ?? "").trim();
  if (!text) return "";
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function formatChina(d: Date): string {
  return d.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface ResearchDigestMessageRow {
  id: string;
  content: string;
  createdAt: Date;
  channel: { name: string };
  imagesList: { ocrText: string | null }[];
  links: {
    id: string;
    url: string;
    urlType: string;
    fetchStatus: string;
    extractedText: string | null;
    artifacts: {
      kind: string;
      status: string;
      content: string | null;
      errorMessage: string | null;
    }[];
  }[];
}

export function buildResearchMessageBlock(row: ResearchDigestMessageRow): string {
  const ocrText = row.imagesList
    .map((image) => clip(image.ocrText, OCR_TEXT_LIMIT))
    .filter(Boolean)
    .join("\n");
  const mergedContent = appendUniqueOcrText(row.content, [ocrText]);
  const parts = [
    `# [${row.channel.name}] ${formatChina(row.createdAt)} messageId=${row.id}`,
    `正文：${clip(mergedContent, SOURCE_TEXT_LIMIT)}`,
  ];

  if (row.links.length > 0) {
    const linkLines = row.links.map((link, index) => {
      const artifact = link.artifacts.find((item) => item.kind === "audio_summary");
      const lines = [
        `链接${index + 1}：[${link.urlType}/${link.fetchStatus}] ${link.url}`,
      ];
      const extracted = clip(link.extractedText, LINK_TEXT_LIMIT);
      if (extracted) lines.push(`链接提取文本：${extracted}`);
      if (artifact?.status === "success" && artifact.content) {
        lines.push(`音频摘要：${clip(artifact.content, AUDIO_SUMMARY_LIMIT)}`);
      } else if (isAudioUrl(link.url)) {
        lines.push(`音频状态：${artifact?.status ?? "not_processed"}，原始音频链接待转写/摘要。`);
      }
      return lines.join("\n");
    });
    parts.push(`原始链接与派生内容：\n${linkLines.join("\n")}`);
  }

  return parts.filter(Boolean).join("\n");
}

export function countResearchDigestArtifacts(rows: ResearchDigestMessageRow[]) {
  const linkCount = rows.reduce((sum, row) => sum + row.links.length, 0);
  const audioLinkCount = rows.reduce(
    (sum, row) => sum + row.links.filter((link) => isAudioUrl(link.url)).length,
    0,
  );
  const audioSummaryCount = rows.reduce(
    (sum, row) =>
      sum +
      row.links.filter((link) =>
        link.artifacts.some((artifact) => artifact.kind === "audio_summary" && artifact.status === "success")
      ).length,
    0,
  );

  return { linkCount, audioLinkCount, audioSummaryCount };
}
