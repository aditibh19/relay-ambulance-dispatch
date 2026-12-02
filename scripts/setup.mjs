import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
const secret = (n) => randomBytes(n).toString("hex");
try {
  writeFileSync(
    ".env",
    "JWT_SECRET=" +
      secret(32) +
      "\nADMIN_PASSWORD=" +
      secret(12) +
      "\nDEMO_PASSWORD=" +
      secret(12) +
      "\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log(
    "Created .env. Use ADMIN_PASSWORD for admin and DEMO_PASSWORD for seeded accounts.",
  );
} catch (e) {
  if (e.code !== "EEXIST") throw e;
  console.log("Using existing .env.");
}
