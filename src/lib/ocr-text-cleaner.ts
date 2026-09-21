/**
 * OCR Text Cleaner - Port from msgflowtrading/ocr_engine.py
 * Removes noise, normalizes tables, and cleans OCR artifacts
 */

// Patterns for OCR meta prefix removal (从 Python 的 _OCR_META_PREFIX_PATTERNS 移植)
const OCR_META_PREFIX_PATTERNS = [
  /^\s*我注意到您要求[^\n]*(?:\n|$)/gm,
  /^\s*我需要说明的是[^\n]*(?:\n|$)/gm,
  /^\s*我需要诚实地告知您这个情况[^\n]*(?:\n|$)/gm,
  /^\s*根据您提供的文本[^\n]*(?:\n|$)/gm,
  /^\s*(?:以下是完整内容|以下是图片中的文字内容)[：:]\s*/gm,
];

// Common noise patterns to remove
const NOISE_PATTERNS = [
  "以下是提取自图片中的文字内容，按其在页面中的位置和段落格式整理：",
  "以下是提取自图片中的文字内容，并尽量保持了原有的排版格式：",
  "根据您的要求，以下是提取自图片中的文字内容，并尽量保持了原有的排版格式：",
  "图片中的文字内容如下：",
  "这张图片中的文字内容如下：",
  "以下是图片中的文字内容：",
  "加微信：",
  "加微信",
  "加科植物微信：",
  "加科植物微信:",
  "红色水印：",
  "黑色正文：",
  "水印文字：",
  "加植物微信：",
  "加植物微信",
  "prp7878",
];

// Stock table headers
const STOCK_TABLE_HEADERS = ["代码", "名称", "涨幅", "现价", "总金额"];
const STOCK_TABLE_AMOUNT_HEADERS = new Set(["总金额", "总市值", "总盈额", "成交额"]);

/**
 * Check if a value looks like a stock percentage cell
 */
function isStockPctCell(value: string): boolean {
  return /^[+-]?\d+(?:\.\d+)?%$/.test(value.trim());
}

/**
 * Check if a value looks like a stock price cell
 */
function looksLikeStockPriceCell(value: string): boolean {
  return /^\d+(?:\.\d+)?$/.test(value.trim());
}

/**
 * Check if a value looks like a stock amount cell
 */
function looksLikeStockAmountCell(value: string): boolean {
  return /^\d+(?:\.\d+)?(?:万|亿)$/.test(value.trim());
}

/**
 * Check if a value looks like a stock code cell
 */
function looksLikeStockCodeCell(value: string): boolean {
  return /^\d{5,8}$/.test(value.trim());
}

/**
 * Check if a value looks like a rank count cell
 */
function looksLikeRankCountCell(value: string): boolean {
  return /^\d{1,3}$/.test(value.trim());
}

/**
 * Check if a value looks like a rank amount cell
 */
function looksLikeRankAmountCell(value: string): boolean {
  return /^[+-]?\d+(?:\.\d+)?$/.test(value.trim());
}

/**
 * Extract vertical stock table rows from cells
 */
function extractVerticalStockRows(cells: string[]): { rows: string[]; index: number } {
  const rows: string[] = [];
  let idx = 0;

  while (idx + 4 < cells.length) {
    const [code, name, pct, price, amount] = cells.slice(idx, idx + 5);

    if (
      !looksLikeStockCodeCell(code) ||
      !name.trim() ||
      !isStockPctCell(pct) ||
      !looksLikeStockPriceCell(price) ||
      !looksLikeStockAmountCell(amount)
    ) {
      break;
    }

    rows.push(`${code} ${name} ${pct} ${price} ${amount}`);
    idx += 5;
  }

  return { rows, index: idx };
}

/**
 * Normalize vertical rank table (column-by-column to row-by-row)
 */
function normalizeVerticalRankTable(lines: string[]): string[] {
  if (lines.length < 12) {
    return lines;
  }

  const groupLabels = new Set(["前五名", "后五名", "前十名", "后十名"]);
  let firstGroupIdx: number | null = null;

  for (let idx = 0; idx < lines.length; idx++) {
    if (groupLabels.has(lines[idx])) {
      firstGroupIdx = idx;
      break;
    }
  }

  if (firstGroupIdx === null) {
    return lines;
  }

  const rebuilt = lines.slice(0, firstGroupIdx);
  let idx = firstGroupIdx;
  let totalRows = 0;

  while (idx < lines.length) {
    const label = lines[idx];
    if (!groupLabels.has(label)) {
      return lines;
    }
    rebuilt.push(label);
    idx++;

    let groupRows = 0;
    while (idx + 3 < lines.length) {
      if (groupLabels.has(lines[idx])) {
        break;
      }

      const [name, count, amount, pct] = lines.slice(idx, idx + 4);

      if (
        !name.trim() ||
        !looksLikeRankCountCell(count) ||
        !looksLikeRankAmountCell(amount) ||
        !isStockPctCell(pct)
      ) {
        break;
      }

      rebuilt.push(`${name} ${count} ${amount} ${pct}`);
      totalRows++;
      groupRows++;
      idx += 4;
    }

    if (groupRows === 0) {
      return lines;
    }

    if (idx < lines.length && !groupLabels.has(lines[idx])) {
      rebuilt.push(...lines.slice(idx));
      break;
    }
  }

  if (totalRows < 4) {
    return lines;
  }

  return rebuilt;
}

/**
 * Normalize vertical stock table (column-by-column to row-by-row)
 */
function normalizeVerticalStockTable(lines: string[]): string[] {
  if (lines.length < 16) {
    return lines;
  }

  // Try to find standard header
  let headerIdx: number | null = null;
  let amountHeader: string | null = null;

  for (let i = 0; i < lines.length - 4; i++) {
    const window = lines.slice(i, i + 5);
    if (
      window[0] === STOCK_TABLE_HEADERS[0] &&
      window[1] === STOCK_TABLE_HEADERS[1] &&
      window[2] === STOCK_TABLE_HEADERS[2] &&
      window[3] === STOCK_TABLE_HEADERS[3] &&
      STOCK_TABLE_AMOUNT_HEADERS.has(window[4])
    ) {
      headerIdx = i;
      amountHeader = window[4];
      break;
    }
  }

  if (headerIdx === null) {
    // Try alternate pattern starting with "代码"
    for (let i = 0; i < lines.length - 15; i++) {
      if (lines[i] !== "代码") {
        continue;
      }

      const cells = lines.slice(i + 1);
      const { rows, index: idx } = extractVerticalStockRows(cells);

      if (rows.length < 3) {
        continue;
      }

      const prefix = lines.slice(0, i).filter((line) => !/^\d{1,3}$/.test(line));
      return [...prefix, "代码 名称 涨幅 现价 总金额", ...rows, ...cells.slice(idx)];
    }
    return lines;
  }

  const cells = lines.slice(headerIdx + 5);
  const { rows, index: idx } = extractVerticalStockRows(cells);

  if (rows.length < 3) {
    return lines;
  }

  const prefix = lines.slice(0, headerIdx).filter((line) => !/^\d{1,3}$/.test(line));
  return [...prefix, `代码 名称 涨幅 现价 ${amountHeader}`, ...rows, ...cells.slice(idx)];
}

/**
 * Normalize vertical compare table
 */
function normalizeVerticalCompareTable(lines: string[]): string[] {
  // Simplified version - can be extended if needed
  return lines;
}

/**
 * Collapse repeated consecutive lines
 */
function collapseRepeatedLines(text: string): string {
  const lines = text.split("\n");
  const result: string[] = [];
  let prevLine: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed !== prevLine) {
      result.push(line);
      prevLine = trimmed;
    }
  }

  return result.join("\n");
}

/**
 * Main OCR text cleaning function
 * Port from msgflowtrading/ocr_engine.py::_clean_ocr_text
 */
export function cleanOcrText(text: string): string {
  if (!text) {
    return text;
  }

  let cleaned = text;

  // Remove noise patterns
  for (const noise of NOISE_PATTERNS) {
    cleaned = cleaned.replace(noise, "");
  }

  // Remove meta prefix patterns
  for (const pattern of OCR_META_PREFIX_PATTERNS) {
    cleaned = cleaned.replace(pattern, "");
  }

  // Split into lines and normalize
  let lines = cleaned.split("\n").map((line) => line.trim()).filter((line) => line);

  // Normalize tables
  lines = normalizeVerticalRankTable(lines);
  lines = normalizeVerticalStockTable(lines);
  lines = normalizeVerticalCompareTable(lines);

  // Join and collapse repeated lines
  const joined = lines.join("\n").trim();
  return collapseRepeatedLines(joined);
}
