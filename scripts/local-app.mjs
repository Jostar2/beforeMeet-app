// Opt-in local runtime. Fixed loopback binding; never enable in Vercel.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
if (process.env.VERCEL) throw new Error("Local AI cannot be enabled on Vercel.");
const mode = process.argv[2];
if (!["dev", "start"].includes(mode) || process.argv.length !== 3) throw new Error("Usage: node scripts/local-app.mjs dev|start");
const next = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const child = spawn(process.execPath, [next, mode, "--hostname", "127.0.0.1", "--port", "3010"], {
  stdio: "inherit", env: { ...process.env, BEFOREMEET_LOCAL_AI: "1" },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.on("exit", (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
