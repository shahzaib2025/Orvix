import { spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const project = process.cwd();
const builder = path.join(project, "node_modules", "electron-builder", "cli.js");
const releaseDirectory = path.resolve(project, "release");
const appDirectory = path.join(project, "release", "win-unpacked");
if (path.dirname(releaseDirectory) !== path.resolve(project)) throw new Error("Unexpected package output path");
if (existsSync(releaseDirectory)) {
  if (path.dirname(realpathSync.native(releaseDirectory)) !== realpathSync.native(project)) throw new Error("Package output points outside this project");
  try {
    rmSync(releaseDirectory, { recursive: true, force: true });
  } catch (error) {
    console.error(`[Orvix] Could not clear release/: ${error.message}`);
    console.error("[Orvix] Close every running Orvix instance, or reboot if the handle is stuck, then retry.");
    process.exit(1);
  }
}

function build(args) {
  const result = spawnSync(process.execPath, [builder, ...args], { cwd: project, stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function brokenNsisCache() {
  const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
  const cacheRoot = process.env.ELECTRON_BUILDER_CACHE
    ? path.resolve(process.env.ELECTRON_BUILDER_CACHE)
    : path.resolve(localAppData, "electron-builder", "Cache");
  const cacheDirectory = path.resolve(cacheRoot, "nsis-3.0.4.1");
  if (path.dirname(cacheDirectory) !== cacheRoot || !existsSync(cacheDirectory)) return null;
  for (const name of readdirSync(cacheDirectory)) {
    const compiler = path.join(cacheDirectory, name, "Bin", "makensis.exe");
    if (!existsSync(compiler)) continue;
    const result = spawnSync(compiler, ["/VERSION"], { stdio: "ignore" });
    return result.status === 0 ? null : cacheDirectory;
  }
  return null;
}

const publish = process.argv.includes("--publish") ? ["--publish", "always"] : [];
const nsisOnly = process.argv.includes("--nsis-only");

function appExecutableReadable() {
  const executable = path.join(appDirectory, "Orvix.exe");
  if (!existsSync(executable)) return false;
  try {
    const handle = openSync(executable, "r");
    closeSync(handle);
    return true;
  } catch {
    return false;
  }
}

// Pack once so resources are applied a single time. electron-builder 26.15.x
// edits the executable twice and breaks its own PE layout on the second pass,
// so packaging runs with signAndEditExecutable disabled and the brand step
// applies the icon and version metadata exactly once before the installer.
let status = build(["--win", "--dir"]);
if (status !== 0) process.exit(status);

if (!appExecutableReadable()) {
  console.error("[Orvix] Orvix.exe is locked after packaging. Quit every running Orvix instance, or reboot if the handle is stuck, then retry.");
  process.exit(1);
}

const brandScript = path.join(project, "scripts", "brand_windows_exe.mjs");
const branded = spawnSync(process.execPath, [brandScript, path.join(appDirectory, "Orvix.exe")], { cwd: project, stdio: "inherit" });
if (branded.error) throw branded.error;
if ((branded.status ?? 1) !== 0) process.exit(branded.status ?? 1);

status = build(["--win", "nsis", "--prepackaged", appDirectory, ...publish]);
if (status !== 0) {
  const cacheDirectory = brokenNsisCache();
  if (cacheDirectory) {
    console.log("[Orvix] Refreshing the damaged local NSIS compiler and retrying setup packaging...");
    try {
      rmSync(cacheDirectory, { recursive: true, force: true });
      status = build(["--win", "nsis", "--prepackaged", appDirectory]);
    } catch (error) {
      console.warn(`[Orvix] Could not refresh the NSIS cache: ${error.message}`);
    }
  }
}
if (status !== 0) process.exit(status);
if (nsisOnly) process.exit(0);

process.exit(build(["--win", "msi", "--prepackaged", appDirectory]));
