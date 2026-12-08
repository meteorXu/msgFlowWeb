import { Prisma } from "@prisma/client";

export type PaperNumericValue = Prisma.Decimal | number | string | null | undefined;

/** Convert a Prisma decimal or scalar to a finite number at a JSON boundary. */
export function paperNumber(value: PaperNumericValue): number | null {
  if (value == null) return null;
  try {
    const decimal = value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value);
    if (!decimal.isFinite()) return null;
    const number = decimal.toNumber();
    return Number.isFinite(number) ? number : null;
  } catch {
    return null;
  }
}

export function paperNumberOrZero(value: PaperNumericValue): number {
  return paperNumber(value) ?? 0;
}

export function paperNumberRequired(value: PaperNumericValue, field: string): number {
  const number = paperNumber(value);
  if (number == null) throw new Error(`${field} is not a finite number`);
  return number;
}
