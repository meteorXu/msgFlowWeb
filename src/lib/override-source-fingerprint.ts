import { createHash } from "crypto";

/**
 * Text fingerprint shared by the override writer and the paper replay.
 *
 * Kept in its own module: the replay must recompute the same hash the admin
 * route stored, but it cannot import signal-override-source (that module
 * imports the replay parser, so the dependency would be circular).
 */
export const OVERRIDE_SOURCE_HASH_VERSION = "override-source-v1";

export interface OverrideSourceFingerprintInput {
  content: string;
  ocrTexts: readonly string[];
  channelName: string | null;
  kolNickname: string | null;
  /** PARSER_VERSION of the release that produced the text. */
  parserVersion: string;
}

export function buildOverrideSourceFingerprint(
  input: OverrideSourceFingerprintInput,
): string {
  const payload = [
    OVERRIDE_SOURCE_HASH_VERSION,
    input.parserVersion,
    input.channelName ?? "",
    input.kolNickname ?? "",
    input.content,
    ...input.ocrTexts,
  ].join("\u0001");
  return createHash("sha256").update(payload).digest("hex").slice(0, 32);
}
