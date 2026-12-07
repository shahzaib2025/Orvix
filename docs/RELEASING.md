# Releasing Orvix updates

Orvix uses `electron-updater` with the public GitHub release feed:

```
https://github.com/shahzaib2025/Orvix
```

Installed apps poll that feed. Nothing is pushed to a user's machine; every app
compares its own version against the newest release.

## One-time setup

1. Create a GitHub token with `repo` scope and keep it out of the repository.
2. Set it only for the release shell:

   ```powershell
   $env:GH_TOKEN = "<token>"
   ```

3. Git Credential Manager already handles the normal `git push`.

## Recommended: release from GitHub Actions

`.github/workflows/release.yml` builds on a clean Windows runner, where no local
antivirus or file lock can interfere.

```powershell
git tag v0.1.1
git push origin main --tags
```

The workflow sets the package version from the tag, builds the monitor, the app,
brands the executable once, and uploads `Orvix-Setup-<version>.exe`, its
`.blockmap` and `latest.yml`. It uses the built-in `GITHUB_TOKEN` with
`contents: write`, so no personal token is needed for CI.

You can also run it manually from **Actions → release → Run workflow** and type
the tag.

## Cut a release locally

Use this only when the machine can run NSIS reliably. Some antivirus setups
corrupt or lock freshly extracted `makensis.exe`; the CI path avoids that.

1. Bump the version. This is what installed apps compare against:

   ```powershell
   npm version patch --no-git-tag-version
   ```

2. Confirm the quality gates:

   ```powershell
   npm run check:secrets
   npm run typecheck
   npm run build
   ```

3. Build and upload the NSIS installer, its blockmap and `latest.yml`:

   ```powershell
   npm run release:win
   ```

   The command needs `GH_TOKEN`. It publishes only the NSIS setup — the update
   channel. The MSI is built separately by `npm run dist:win` and stays a manual
   download.

4. Tag the same version and push:

   ```powershell
   git add package.json package-lock.json
   git commit -m "Release v0.1.1"
   git tag v0.1.1
   git push origin main --tags
   ```

5. On GitHub, open the draft release created by electron-builder, confirm these
   assets are attached, then publish it:

   - `Orvix-Setup-<version>.exe`
   - `Orvix-Setup-<version>.exe.blockmap`
   - `latest.yml`

A release without `latest.yml` is invisible to the updater.

## What users see

- Settings → About & Updates shows the installed version.
- A background check runs 15 seconds after launch, then every 4 hours.
- When a newer version exists, the panel offers **Download**.
- When the download finishes, it offers **Restart & update**.
- The restart is refused while an Agent task or voice session is running.

## Rules

- Auto-update only works with the NSIS installer. `electron-updater` does not
  update MSI installs.
- Keep old releases and their `.blockmap` files. Deleting them turns delta
  updates into full downloads.
- Never overwrite an existing installer asset. Publish a new version instead.
- User data lives in `%APPDATA%\Orvix`, outside the install directory, so
  updates preserve tasks, keys and settings.
- Code signing is not configured yet. Until a certificate is added, Windows may
  show a SmartScreen warning on install. The update mechanism itself works.

## Troubleshooting

### `Could not find any Python installation to use`

`msgpackr-extract` is an optional native accelerator that arrives through
`@opencode-ai/plugin → msgpackr`. `msgpackr` falls back to pure JavaScript
without it. Packaging skips native rebuilds (`npmRebuild: false`), so this
should not block a release. If it reappears, confirm `npmRebuild: false` is
still in `electron-builder.yml`; do not install Python just for this module.

### `401 Unauthorized`

The token is missing from the current shell, expired, or was revoked. Set it
again with `$env:GH_TOKEN = Read-Host "GitHub token"`.

### `403 Forbidden`

The fine-grained token lacks **Contents: Read and write**, or the resource
owner is not `shahzaib2025`.

### `light.exe` / `LGHT0217` / ICE action failed

The MSI target is validating through the Windows Installer service, which is
unavailable in some restricted sessions. This does not affect releases:
`npm run release:win` builds NSIS only. If you need an MSI, run
`npm run dist:win` from an interactive session with the Windows Installer
service running (`Get-Service msiserver`).

### `spawn EBUSY` or `makensis.exe` exits with `3221225477`

`3221225477` is `0xC0000005`, an access violation. It means the NSIS compiler on
disk is corrupt. `EBUSY` means a security product or a stale handle is holding
the newly extracted executable.

Delete the cache and rebuild, ideally after a reboot:

```powershell
Remove-Item "$env:LOCALAPPDATA\electron-builder\Cache\nsis-3.0.4.1" -Recurse -Force
Remove-Item "$env:LOCALAPPDATA\electron-builder\Cache\7zip@1.0.0" -Recurse -Force
npm run release:win
```

If it returns, use the GitHub Actions workflow instead of building locally.

### `After Resource section, sections except for relocation are not supported`

electron-builder 26.15.x edits the Windows executable twice, and the second pass
cannot read the layout produced by the first. Packaging runs with
`signAndEditExecutable: false`; `scripts/brand_windows_exe.mjs` applies the icon
and version metadata exactly once between packing and the installer build.

## Rollback

Publish a fixed forward version. Do not rely on downgrades; `electron-updater`
is configured with `allowDowngrade = false`.
