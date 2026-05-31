import { prisma } from "@/lib/db";
import bcrypt from "bcryptjs";

export async function createAdminUser(username: string, password: string) {
  const passwordHash = await bcrypt.hash(password, 12);
  return prisma.admin.create({
    data: { username, passwordHash },
  });
}

if (require.main === module) {
  const username = process.argv[2] || "admin";
  const password = process.argv[3] || "admin123";

  createAdminUser(username, password)
    .then((admin) => {
      console.log(`Admin created: ${admin.username} (ID: ${admin.id})`);
      console.log(`Default password: ${password}`);
      console.log("IMPORTANT: Change this password after first login!");
      process.exit(0);
    })
    .catch((error) => {
      if (error.code === "P2002") {
        console.log("Admin user already exists");
      } else {
        console.error("Error creating admin:", error);
      }
      process.exit(1);
    });
}