import { appendUniqueOcrText } from "@/lib/text-normalize";
import type { BriefMessage } from "@/lib/brief-types";

const NOISE_PHRASES = [
  "我发布了新作品",
  "我发布了新视频",
  "我发布了新专栏",
  "我上传了",
  "投稿了",
  "快来看看",
];

const NOISE_PLACEHOLDER_RE = /\[图片\]|\[视频\]|【[^】]*】/g;
const NOISE_SEPARATOR_RE = /[；;，,、。.!！?？·•|\-—~\s]+/g;
const NOISE_MEMBERSHIP_RE = /欢迎[\s\S]{0,40}?加入(本群|群聊|本群聊|群)|[^；;。\n]{1,30}?(?:退出了?|被移出)(本群|群聊|群)/g;

export function isNoiseMessage(m: BriefMessage): boolean {
  const hasMaterialLink = m.links.some(
    (l) => l.urlType === "docx" || (l.fetchStatus === "success" && Boolean(l.extractedText?.trim())),
  );
  if (hasMaterialLink) return false;

  const text = appendUniqueOcrText(m.content, m.ocrTexts);
  let remainder = text.replace(NOISE_PLACEHOLDER_RE, "");
  remainder = remainder.replace(NOISE_MEMBERSHIP_RE, "");
  for (const phrase of NOISE_PHRASES) remainder = remainder.split(phrase).join("");
  remainder = remainder.replace(NOISE_SEPARATOR_RE, "").trim();
  return remainder.length === 0;
}
