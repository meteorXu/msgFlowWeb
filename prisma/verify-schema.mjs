import { PrismaClient } from "@prisma/client";

const tableName = "SignalClassificationRun";
const expectedColumns = ["initialMessageCursor", "initialHistoryCursor"];
const forbiddenColumns = ["initialmessagecursor", "initialhistorycursor"];

const prisma = new PrismaClient();

try {
  const rows = await prisma.$queryRaw`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = ${tableName}
  `;
  const actual = new Set(rows.map((row) => row.column_name));
  const failures = [
    ...expectedColumns.filter((name) => !actual.has(name)).map((name) => `missing ${tableName}.${name}`),
    ...forbiddenColumns.filter((name) => actual.has(name)).map((name) => `unexpected ${tableName}.${name}`),
  ];

  console.log(`${tableName}: ${[...actual].sort().join(", ")}`);

  if (failures.length > 0) {
    throw new Error(`Migrated schema identifier check failed: ${failures.join(", ")}`);
  }

  console.log("Schema identifier verification passed.");
} finally {
  await prisma.$disconnect();
}
