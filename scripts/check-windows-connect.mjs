import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const defaults = parseEnv(readFileSync(".env.example", "utf8"));
const archive = readFileSync(process.argv[2]);
for (const name of [
  "T3CODE_CLERK_PUBLISHABLE_KEY",
  "T3CODE_CLERK_JWT_TEMPLATE",
  "T3CODE_CLERK_CLI_OAUTH_CLIENT_ID",
  "T3CODE_RELAY_URL",
]) {
  if (!defaults[name] || !archive.includes(defaults[name])) {
    throw new Error("Missing Windows Connect configuration: " + name);
  }
}
if (!archive.includes("ElectronManagedAuthShell-")) {
  throw new Error("Missing Windows Connect sign-in module");
}
console.log("Windows Connect configuration and sign-in module present");
