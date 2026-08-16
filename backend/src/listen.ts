import { execFileSync } from "node:child_process";
import type { Express } from "express";
import { logger } from "./observability/logger.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pidsOnPort(port: number): number[] {
  try {
    if (process.platform === "win32") {
      const out = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $_.OwningProcess }`,
        ],
        { encoding: "utf8" },
      );
      return [...new Set(out.split(/\s+/).map(Number).filter((n) => n > 0 && n !== process.pid))];
    }
    const out = execFileSync("sh", ["-c", `lsof -ti tcp:${port} || true`], { encoding: "utf8" });
    return [...new Set(out.split(/\s+/).map(Number).filter((n) => n > 0 && n !== process.pid))];
  } catch {
    return [];
  }
}

export function freePort(port: number): number[] {
  const pids = pidsOnPort(port);
  for (const pid of pids) {
    try {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        execFileSync("kill", ["-9", String(pid)], { stdio: "ignore" });
      }
      logger.info({ pid, port }, "freed_stale_listener");
    } catch {
      /* already gone */
    }
  }
  return pids;
}

export async function listenOnPort(app: Express, port: number, host: string): Promise<void> {
  freePort(port);
  await sleep(400);

  for (let attempt = 1; attempt <= 6; attempt++) {
    const ok = await new Promise<boolean>((resolve) => {
      const server = app.listen(port, host, () => {
        logger.info({ port }, "deepdesk_backend_listening");
        resolve(true);
      });
      server.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE") {
          logger.warn({ port, attempt }, "port_busy_retrying");
          resolve(false);
          return;
        }
        logger.error({ err }, "listen_failed");
        resolve(false);
      });
    });
    if (ok) return;
    freePort(port);
    await sleep(500 * attempt);
  }
  throw new Error(`Port ${port} is still in use after retries`);
}
