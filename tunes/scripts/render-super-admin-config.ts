import { parseConfig } from "../server/admin/config";

try {
  const runtime = JSON.parse(process.env.SUPER_ADMIN_RUNTIME_CONFIG ?? "");
  if (!runtime || typeof runtime !== "object" || Array.isArray(runtime) ||
      ["origin", "clientId", "clientSecret", "creatorClientId"].some(field => Object.hasOwn(runtime, field))) {
    throw new Error("Invalid private config");
  }
  const config = parseConfig({
    ...runtime,
    origin: "https://explorers.earth",
    clientId: process.env.SUPER_ADMIN_GOOGLE_CLIENT_ID,
    clientSecret: process.env.SUPER_ADMIN_GOOGLE_CLIENT_SECRET,
    creatorClientId: process.env.GOOGLE_CLIENT_ID,
  });
  if (config.keys.environment !== "production") throw new Error("Invalid private config");
  const payload = JSON.stringify(config) + "\n";
  if (Buffer.byteLength(payload) > 65_536) throw new Error("Invalid private config");
  process.stdout.write(payload);
} catch {
  process.stderr.write("Super Admin configuration is missing or invalid. Check its protected environment entries.\n");
  process.exitCode = 1;
}
