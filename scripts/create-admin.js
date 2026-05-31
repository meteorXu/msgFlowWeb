const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");

async function main() {
  const username = process.argv[2] || "admin";
  const password = process.argv[3] || "admin123";

  const prisma = new PrismaClient();

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const admin = await prisma.admin.create({
      data: { username, passwordHash },
    });
    console.log(`Admin created: ${admin.username} (ID: ${admin.id})`);
    console.log(`Password: ${password}`);
    console.log("IMPORTANT: Change this password after first login!");
  } catch (error) {
    if (error.code === "P2002") {
      console.log("Admin user already exists");
    } else {
      console.error("Error:", error);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main();