import { spawn, execFile } from "node:child_process";
import { parseEnv, promisify } from "node:util";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { context, failure } from "@/lib/server";
import { studioRoot } from "@/lib/studio-root.mjs";

const execFileAsync = promisify(execFile);

async function commandLine(pid: number) {
  if (process.platform === "win32") {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}").CommandLine`,
      ],
      { windowsHide: true },
    );
    return stdout;
  }
  try {
    return await readFile(`/proc/${pid}/cmdline`, "utf8");
  } catch {
    return "";
  }
}

async function existingWorkerPids() {
  if (process.platform === "win32") {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'worker/index\\.mjs' } | Select-Object -ExpandProperty ProcessId",
      ],
      { windowsHide: true },
    );
    return stdout
      .split(/\s+/)
      .map(Number)
      .filter((pid) => Number.isSafeInteger(pid) && pid > 1);
  }
  const { stdout } = await execFileAsync("ps", ["-eo", "pid=,args="]);
  return stdout
    .split("\n")
    .filter((line) => line.includes("worker/index.mjs") && /\bnode\b/.test(line))
    .map((line) => Number(line.trim().split(/\s+/, 1)[0]))
    .filter((pid) => Number.isSafeInteger(pid) && pid > 1);
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  try {
    const { db } = await context(request);
    if (db.query("jobs", { status: "running" }).length)
      return Response.json(
        { error: "Wait for the active job to finish before reconnecting." },
        { status: 409 },
      );

    const cwd = studioRoot;
    const pidPath = path.join(cwd, "data", "worker.pid");
    // In Docker the coordinator is another container whose process cannot be seen from here. Ask it to exit; its restart policy starts it again with the saved settings.
    if (existsSync("/.dockerenv")) {
      const flag = path.join(cwd, "data", "worker.restart");
      await writeFile(flag, new Date().toISOString());
      for (let i = 0; i < 40 && existsSync(flag); i++) await delay(500);
      if (existsSync(flag))
        return Response.json({ error: "The coordinator did not respond. Make sure its container is running, or restart it with Docker." }, { status: 409 });
      return Response.json({ ok: true, message: "Coordinator is restarting with the saved settings. Give it a few seconds." });
    }
    let oldPid: number;
    try {
      oldPid = Number((await readFile(pidPath, "utf8")).trim());
    } catch {
      const candidates = (await existingWorkerPids()).filter(
        (pid) => pid !== process.pid,
      );
      if (candidates.length !== 1)
        return Response.json(
          { error: "Could not safely identify one local coordinator process." },
          { status: 409 },
        );
      oldPid = candidates[0];
    }
    if (!Number.isSafeInteger(oldPid) || oldPid <= 1 || oldPid === process.pid)
      return Response.json(
        { error: "Coordinator process could not be identified safely." },
        { status: 409 },
      );

    if (alive(oldPid)) {
      const cmd = await commandLine(oldPid);
      if (!cmd.includes("worker/index.mjs"))
        return Response.json(
          { error: "Coordinator process could not be identified safely." },
          { status: 409 },
        );
      process.kill(oldPid, "SIGTERM");
      for (let i = 0; i < 50 && alive(oldPid); i++) await delay(100);
      if (alive(oldPid))
        return Response.json(
          { error: "Coordinator did not stop. Wait briefly and try again." },
          { status: 409 },
        );
    }

    const envPath = path.join(cwd, ".env.local");
    const workerEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...parseEnv(await readFile(envPath, "utf8")),
    };
    if (process.platform === "win32") {
      try {
        const { stdout } = await execFileAsync(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            "[Environment]::GetEnvironmentVariable('Path','User')",
          ],
          { windowsHide: true },
        );
        const userPath = stdout.trim();
        const inheritedPath = workerEnv.Path || workerEnv.PATH || "";
        workerEnv.Path = userPath
          ? `${userPath};${inheritedPath}`
          : inheritedPath;
        delete workerEnv.PATH;
      } catch {}
    }

    await mkdir(path.dirname(pidPath), { recursive: true });
    const child = spawn(process.execPath, ["worker/index.mjs"], {
      cwd,
      env: workerEnv,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", () => resolve());
      child.once("error", reject);
    });
    child.unref();
    await delay(500);
    const startedPid = Number((await readFile(pidPath, "utf8")).trim());
    if (startedPid !== child.pid || !alive(startedPid))
      return Response.json(
        { error: "Coordinator exited during startup. Check the server log and saved settings." },
        { status: 500 },
      );
    return Response.json({ ok: true, message: "Coordinator restarted with saved settings." });
  } catch (error) {
    return failure(error);
  }
}
