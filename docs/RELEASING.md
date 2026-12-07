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

## Cut a release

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

## Rollback

Publish a fixed forward version. Do not rely on downgrades; `electron-updater`
is configured with `allowDowngrade = false`.
