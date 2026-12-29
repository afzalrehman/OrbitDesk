const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startCommands, workspaceStatus } = require("../dist-electron/projectLauncher.js");

async function run(id, root, step) {
  startCommands(id, root, [{ name: "check", directory: "", ...step }]);
  for (let attempt = 0; attempt < 150; attempt++) {
    const [status] = workspaceStatus(id);
    if (!["starting", "running"].includes(status.state)) return status;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Command did not finish");
}

test("a selected Python environment is activated before the command runs", { skip: process.platform !== "win32" }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit's launcher "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }));
  const addEnvironment = (name, activate) => {
    const scripts = path.join(root, name, "Scripts");
    fs.mkdirSync(scripts, { recursive: true });
    fs.writeFileSync(path.join(root, name, "pyvenv.cfg"), "");
    fs.writeFileSync(path.join(scripts, "python.exe"), "");
    if (activate) fs.writeFileSync(path.join(scripts, "Activate.ps1"), activate);
  };
  addEnvironment("venv", "$env:ACTIVATED = 'yes'");
  addEnvironment("broken", "throw 'activation failed'");
  addEnvironment("bare");
  const command = "Write-Output \"flag=$env:ACTIVATED venv=$env:VIRTUAL_ENV\"; (Get-Command python).Source";

  const [active, broken, bare, plain] = await Promise.all([
    run(1, root, { command, pythonVenv: "venv" }),
    run(2, root, { command, pythonVenv: "broken" }),
    run(3, root, { command, pythonVenv: "bare" }),
    run(4, root, { command: "Write-Output 'plain'" }),
  ]);
  for (const [id, pythonVenv] of [[5, "venv"], [6, undefined]]) {
    const encoding = await run(id, root, { command: "Write-Output $env:PYTHONIOENCODING", pythonVenv });
    assert.equal(encoding.output.trim().split(/\r?\n/).at(-1), "utf-8", "Python output is not limited to the Windows code page");
  }
  assert.equal(active.state, "completed", active.output);
  assert.match(active.output, /^Activated: .*Activate\.ps1\r?\nflag=yes /);
  // Commands still use the environment when its activation script fails or does not exist.
  for (const [status, name, message] of [[broken, "broken", "activation failed"], [bare, "bare", "Using Python environment"]]) {
    assert.equal(status.state, "completed", status.output);
    assert.ok(status.output.includes(message), status.output);
    assert.ok(status.output.includes(path.join(root, name, "Scripts", "python.exe")), status.output);
  }
  assert.equal(plain.output.trim(), "plain");
});
