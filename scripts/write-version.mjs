import { writeFileSync } from "node:fs";

const version = process.env.VITE_APP_VERSION || "dev";
writeFileSync("public/version.json", JSON.stringify({ version }, null, 2) + "\n");
