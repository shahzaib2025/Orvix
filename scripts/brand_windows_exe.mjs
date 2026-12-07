// Applies the Orvix icon and version metadata to the packaged executable once.
// electron-builder 26.15.x edits Windows resources twice, and its own second
// pass rejects the layout the first pass produced. Packaging therefore runs
// with `signAndEditExecutable: false` and this script does the single edit.

import fs from "node:fs";
import path from "node:path";
import { NtExecutable, NtExecutableResource, Resource, Data } from "resedit";

const project = process.cwd();
const exePath = path.resolve(process.argv[2] ?? path.join(project, "release", "win-unpacked", "Orvix.exe"));
const iconPath = path.join(project, "build", "icons", "icon.ico");
const pkg = JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8"));

if (!fs.existsSync(exePath)) {
  console.error(`[Brand] Executable not found: ${exePath}`);
  process.exit(1);
}
if (!fs.existsSync(iconPath)) {
  console.error(`[Brand] Icon not found: ${iconPath}`);
  process.exit(1);
}

const productName = pkg.productName || "Orvix";
const version = pkg.version || "0.0.0";

const buffer = fs.readFileSync(exePath);
const executable = NtExecutable.from(buffer, { ignoreCert: true });
const resources = NtExecutableResource.from(executable);

const versionInfos = Resource.VersionInfo.fromEntries(resources.entries);
const versionInfo = versionInfos.length > 0 ? versionInfos[0] : Resource.VersionInfo.createEmpty();
const languages = versionInfo.getAllLanguagesForStringValues();
const language = languages.length > 0 ? languages[0] : { lang: 0x0409, codepage: 1200 };

versionInfo.setStringValues(language, {
  FileDescription: productName,
  ProductName: productName,
  CompanyName: "Orvix",
  LegalCopyright: "Copyright © 2026 Orvix",
  InternalName: productName,
  OriginalFilename: "Orvix.exe",
  FileVersion: version,
  ProductVersion: version,
});
versionInfo.setFileVersion(version);
versionInfo.setProductVersion(version);
versionInfo.outputToResourceEntries(resources.entries);

const iconFile = Data.IconFile.from(fs.readFileSync(iconPath));
Resource.IconGroupEntry.replaceIconsForResource(
  resources.entries,
  1,
  language.lang,
  iconFile.icons.map(item => item.data),
);

resources.outputResource(executable);
fs.writeFileSync(exePath, Buffer.from(executable.generate()));
console.log(`[Brand] Applied ${productName} ${version} icon and metadata to ${path.relative(project, exePath)}`);
