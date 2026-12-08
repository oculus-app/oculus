import net from "node:net";
import { join } from "node:path";

const SUN_PATH_LIMIT = 104;

export interface KeydSite {
  canvas: string;
  login_path: string;
  sso: string | null;
  ed: string;
}

export function keydSocketPath(dataDir: string): string {
  const inside = join(dataDir, ".oculus", "keyd.sock");
  if (Buffer.byteLength(inside, "utf8") < SUN_PATH_LIMIT) {
    return inside;
  }
  return join(dataDir, ".keyd.sock");
}

export function callKeyd(
  socketPath: string,
  request: Record<string, unknown>,
  timeoutMs = 10_000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let settled = false;
    let buf = Buffer.alloc(0);

    const finish = (err: Error | null, reply?: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(reply!);
    };

    const timer = setTimeout(() => {
      finish(new Error(`keyd request ${String(request.op)} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.once("error", (err) => finish(err));

    socket.once("connect", () => {
      socket.write(`${JSON.stringify(request)}\n`);
    });

    socket.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const nl = buf.indexOf(0x0a);
      if (nl === -1) return;
      const line = buf.subarray(0, nl).toString("utf8");
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (typeof parsed.error === "string") {
          finish(
            new Error(
              `keyd ${String(request.op)} error (${parsed.error}): ${String(parsed.detail ?? "")}`,
            ),
          );
          return;
        }
        finish(null, parsed);
      } catch (e) {
        finish(new Error(`keyd returned invalid JSON: ${String(e)}`));
      }
    });

    socket.once("end", () => {
      finish(new Error(`keyd closed connection before replying to ${String(request.op)}`));
    });
  });
}

export async function waitForKeyd(
  socketPath: string,
  isAlive: () => boolean,
  timeoutMs = 10_000,
): Promise<{ version: string; source_hash: string; pid: number }> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    if (!isAlive()) {
      throw new Error("debug oculus-keyd exited before accepting connections");
    }
    try {
      const reply = await callKeyd(socketPath, { op: "ping" }, 1000);
      return {
        version: String(reply.version ?? ""),
        source_hash: String(reply.source_hash ?? ""),
        pid: Number(reply.pid ?? 0),
      };
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  throw new Error(`timed out waiting for debug oculus-keyd at ${socketPath}: ${String(lastErr)}`);
}

export async function seedKeyd(socketPath: string, site: KeydSite): Promise<void> {
  // Set site first: moving the site clears sessions in the vault.
  await callKeyd(socketPath, { op: "site_set", site });
  await callKeyd(socketPath, {
    op: "session_put",
    kind: "canvas",
    value: "canvas_session=bench-canvas-session",
    canvas: site.canvas,
  });
  await callKeyd(socketPath, {
    op: "session_put",
    kind: "ed",
    value: "bench-ed-token",
    canvas: site.canvas,
  });
  await callKeyd(socketPath, { op: "session_mark", authenticated: true });

  const status = await callKeyd(socketPath, { op: "session_status" });
  if (!status.canvas || !status.ed || !status.authenticated || status.signed_out) {
    throw new Error(`unexpected keyd session_status after seeding: ${JSON.stringify(status)}`);
  }
}
