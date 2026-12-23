import fs from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Machines } from "../src/machines";
import { readTmux } from "../src/tmuxSetup";
import { sshProblem } from "../src/userSsh";
import {
  fromWindowsPath,
  isWindowsUname,
  windowsPtyCommand,
  windowsSetup,
  windowsShellProblem,
  winSftpPath,
} from "../src/windowsSetup";

const memStore = () => {
  const m = new Map<string, unknown>();
  return {
    getSetting: (k: string) => m.get(k),
    setSetting: (k: string, v: unknown) => void m.set(k, v),
  } as never;
};

describe("Windows computers (windowsSetup.ts)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodaro-win-"));
  const machines = new Machines({
    store: memStore(),
    dataDir: dir,
    localPort: 1,
    localHost: "127.0.0.1",
    inUse: () => new Set(),
  });
  afterAll(
    () => (machines.close(), fs.rmSync(dir, { recursive: true, force: true })),
  );

  it("a Windows PC gets its PowerShell setup, with Nodaro’s key and its user, quoted for PowerShell", () => {
    const m = machines.add({
      name: "nokenwpc",
      host: "192.168.1.214",
      user: "ropeai",
      os: "windows",
    });
    expect(m.os).toBe("windows");
    const v = machines.view().machines.find((x) => x.id === m.id)!;
    const key = machines.publicKey().line;
    expect(v.windowsSetup).toContain(`$key = '${key}'`);
    expect(v.windowsSetup).toContain(`$user = 'ropeai'`);
    expect(v.windowsSetup).toContain("administrators_authorized_keys");
    expect(v.windowsSetup).toContain("DefaultShell");
    // a Mac gets none
    const mac = machines.add({ name: "Mac", host: "mac.local", user: "seth" });
    expect(
      machines.view().machines.find((x) => x.id === mac.id)!.windowsSetup,
    ).toBeUndefined();
    expect(windowsSetup("k", "o'brien")).toContain(`$user = 'o''brien'`);
  });

  it("the key step copes with a locked authorized_keys left by a setup by hand", () => {
    const s = windowsSetup("ssh-ed25519 AAAA nodaro", "ropeai");
    const step = s.slice(s.indexOf("4/4"));
    // Administrators take the file (and the user's .ssh) before reading it, then hand it back
    expect(step.indexOf("takeown /f $file /a")).toBeGreaterThan(-1);
    expect(step.indexOf("takeown /f $file /a")).toBeLessThan(
      step.indexOf("Get-Content $file"),
    );
    expect(step).toContain("takeown /f $parent /a");
    expect(step).toContain("icacls $file /setowner $owner");
    // a read that still fails says what to do, instead of PowerShell's own error
    expect(step).toMatch(/try \{ \$lines = .*Get-Content \$file.*\} catch \{ throw "Couldn't read/);
    // admin by SID, and the user's own file always gets the key; the shared one for admins too
    expect(step).toContain("Get-LocalGroupMember -SID 'S-1-5-32-544'");
    expect(step).toContain('& $addKey "$dir\\.ssh\\authorized_keys"');
    expect(step).toMatch(/if \(\$isAdmin\) \{ & \$addKey "\$env:ProgramData\\ssh\\administrators_authorized_keys"/);
    expect(step).not.toContain("Select-String");
    // written again as ASCII (a UTF-16 file from `echo > file` is unreadable to sshd)
    expect(step).toContain("Set-Content -Path $file -Value $lines -Encoding ascii");
  });

  it("another user on the same computer: named after it, its confirmed host key and kind carry over", () => {
    const first = machines.list().find((m) => m.name === "nokenwpc")!;
    (machines as unknown as { save: (l: unknown) => void }).save(
      machines
        .list()
        .map((m) => (m.id === first.id ? { ...m, hostKey: "AAAA" } : m)),
    );
    const second = machines.add({ host: "192.168.1.214", user: "seth" });
    expect(second).toMatchObject({
      name: "nokenwpc (seth)",
      hostKey: "AAAA",
      os: "windows",
    });
    expect(() =>
      machines.add({ host: "192.168.1.214", user: "ROPEAI" }),
    ).toThrow(/here already/);
    // another port is another SSH server: nothing carries over
    expect(
      machines.add({ host: "192.168.1.214", port: 2222, user: "seth" }).hostKey,
    ).toBeNull();
  });

  it("can be switched between Windows and Mac/Linux", () => {
    const m = machines.list().find((x) => x.name === "Mac")!;
    expect(machines.update(m.id, { os: "windows" }).os).toBe("windows");
    expect(machines.update(m.id, { os: "unix" }).os).toBeUndefined();
  });

  it("paths: bash’s /c/Users/… is C:/Users/… for Windows’ SFTP, and C:\\… as typed is /c/… for bash", () => {
    expect(winSftpPath("/c/Users/ropeai/projects")).toBe(
      "C:/Users/ropeai/projects",
    );
    expect(winSftpPath("/d")).toBe("D:/");
    expect(winSftpPath("/home/seth")).toBe("/home/seth");
    expect(fromWindowsPath("C:\\Users\\ropeai\\code")).toBe(
      "/c/Users/ropeai/code",
    );
    expect(fromWindowsPath("~/projects/x")).toBe("~/projects/x");
    expect(isWindowsUname("MINGW64_NT-10.0-22631 3.4.10")).toBe(true);
    expect(isWindowsUname("Darwin 23.1.0")).toBe(false);
  });

  it("says exactly why commands don’t run there", () => {
    expect(
      windowsShellProblem(
        "pc",
        "'bash' is not recognized as an internal or external command",
        "",
      ),
    ).toMatch(/cmd or PowerShell/);
    expect(
      windowsShellProblem(
        "pc",
        "bash : The term 'bash' is not recognized as the name of a cmdlet",
        "",
      ),
    ).toMatch(/cmd or PowerShell/);
    expect(
      windowsShellProblem(
        "pc",
        "Windows Subsystem for Linux has no installed distributions.",
        "",
      ),
    ).toMatch(/WSL/);
    expect(windowsShellProblem("pc", "", "Linux 5.15.0-microsoft")).toMatch(
      /WSL/,
    );
    expect(
      windowsShellProblem("pc", "/c/Users/x\nMINGW64_NT", "MINGW64_NT"),
    ).toBeNull();
    expect(
      sshProblem(
        "pc",
        new Error("All configured authentication methods failed"),
        true,
      ),
    ).toMatch(/administrators_authorized_keys/);
    expect(sshProblem("pc", new Error("connect ECONNREFUSED"), true)).toMatch(
      /OpenSSH Server isn’t running/,
    );
    expect(sshProblem("mac", new Error("connect ECONNREFUSED"))).toMatch(
      /Remote Login/,
    );
  });

  it("a command in a terminal survives Windows’ sshd, which passes it to bash -c unquoted", () => {
    const cmd = `bash -lc 'read x; echo "got  $x $((1+1))"; exit 7'`;
    const word = windowsPtyCommand(cmd);
    // one word with nothing for Windows to split or strip
    expect(word).not.toMatch(/[\s"'\\]/);
    const r = spawnSync("bash", ["-c", word], { input: "typed\n", encoding: "utf8" });
    expect(r.stdout).toBe("got  typed 2\n");
    expect(r.status).toBe(7);
  });

  it("tmux: Git Bash has none, and says what still works", () => {
    const t = readTmux({
      code: 0,
      stdout: "MINGW64_NT-10.0-22631\n",
      stderr: "",
    });
    expect(t).toMatchObject({
      installed: false,
      os: "windows",
      canInstall: false,
      command: null,
    });
    expect(t.error).toMatch(/Terminal tabs still work/);
  });
});
