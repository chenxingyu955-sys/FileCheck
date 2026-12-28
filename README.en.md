# FileCheck 2.0

[简体中文](README.md) · [License](LICENSE)

Check filenames before copying, compare files afterwards, and preview batch renames. FileCheck runs locally on 64-bit Windows with .NET Framework 4.8 or newer.

![Storage analysis](docs/workspace.png)

## Storage and backups

Keep the extracted folder intact, including the bundled Node.js runtime in `hub`. Select a source folder below the drive root and a separate optional backup target. **Analyze & back up** opens a local browser session. Keep the launch URL private.

- Review folder usage, large files, empty folders, similar names and SHA-256 verified duplicates. Similar names alone do not qualify for cleanup. Checked copies move to `.filecheck-v2/trash` on the source volume. This is reversible and still uses disk space.
- Preview one-way incremental backups. The default copies new files and preserves existing files. Opt in to archive changed files under `.filecheck-v2/versions` before updating them. Target-only files stay in place. Backup applies to the full preview regardless of the search filter. To resume, run a fresh preview and start again. Verified complete chunks in `.filecheck-v2/parts` are reused.
- Set a daily run in server local time. The service must be running for that folder pair. Keep FileCheck open on Windows. A missed run can start later the same day. No system task is installed. For a persistent service, see [NAS deployment](NAS.md).

Use trusted, separate directories. Avoid other writers during operations. Links and reserved `.filecheck-v2` folders are excluded. Check skipped items. Plan for archive and partial file storage. Backups cover regular file contents only.

## Getting started

Extract the full portable archive and open **FileCheck.exe**. Select **English** in the top bar. Language and theme preferences are stored in `%LOCALAPPDATA%\FileCheck\preferences.json`. Windows dialogs and system errors may use the system language.

- **Preflight** checks names and potential conflicts. Drag folders into the source and target fields. The source contents map directly into the target. Without a target, path lengths are relative. NAS warnings assume a limit of 255 UTF-8 bytes per component. Check the settings of your particular volume and share.
- **Verify files** compares exact, case-sensitive relative paths, sizes and SHA-256 digests. Pause writes during verification. The table shows differences and skipped entries. The footer counts identical files. Permissions, timestamps and alternate streams are outside the comparison.
- **Rename** changes ordinary files and preserves their last extension. Find is case-sensitive. Preview computes file fingerprints. Confirmation applies to **every eligible row matching the filters**, regardless of selection. Back up important data and try a copy first.
- **Undo** uses history protected by your Windows account under `%LOCALAPPDATA%\FileCheck\History`. Undo the most recent batch first. Changed files and occupied names are skipped. Interrupted batches can be partially applied. Check the folder manually if history is incomplete.

Links, reparse points and inaccessible items may be skipped. Rename also skips hidden and system entries. FileCheck does not copy, synchronize or delete files.

**Export** saves the entire report as CSV or JSON. CSV uses UTF-8 with a BOM and prefixes formula-like cells with an apostrophe. Use JSON for exact strings. Both formats can include sensitive paths.

## Build and test

Install Node.js 24 or later and run `.\desktop\build.ps1 -Test` in PowerShell from the repository root. Run `node --test scan.test.js hub/hub.test.mjs` for both browser tools. The desktop output is in `desktop/bin`. Packaging with `.\desktop\package.ps1` uses Node.js v26.15.0 x64 and its [third-party notices](hub/NODE-LICENSE.txt). The standalone Chinese page in `index.html` only supports read-only preflight.

FileCheck uses the [MIT + NO CLAUDE License 1.0](LICENSE), a source-available license with exclusions. Review Section 2 before redistribution.
