const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");
require("dotenv").config({ path: ".env.local" });

async function main() {
  const username = process.argv[2] || "admin";
  const password = process.argv[3] || "admin123";

  const prisma = new PrismaClient();

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const admin = await prisma.admin.upsert({
      where: { username },
      update: { passwordHash },
      create: { username, passwordHash },
    });
    console.log(`Admin upserted: ${admin.username} (ID: ${admin.id})`);
  } catch (error) {
    console.error("Error:", error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
