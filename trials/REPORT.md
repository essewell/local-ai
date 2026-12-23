# Step 1 packaging trials: interim report (parked 2026-12-23, UNFINISHED)

Test machine: Windows 11 desktop, 8-core CPU, 32 GB RAM, NVIDIA 12 GB card. A fast desktop is not proof for a laptop.
Electron 45.8.2 (bundles Node 24.24.0 per releases.electronjs.org), electron-builder 26.18.0. No model was loaded.

## Trial A: memory

Server unchanged, fake Ollama (endless stream), fake GPU. Figures are MB of private working set / committed private bytes,
summed over all processes. Judge against private working set (what Task Manager shows).

**Short check run (8 s settle, 1 sample each). Indicative only.** Each run was confirmed streaming in the window.

| Target | Idle | Streaming | Idle processes |
|---|---|---|---|
| Electron, `electron .` | 116 / 269 | 159 / 281 | 4 |
| Electron, packaged | 106 / 259 | 152 / 284 | 4 |
| Edge tab + `node server.js` | 476 / 882 | 419 / 698 | 22 |
| Chrome tab + `node server.js` | 245 / 481 | 288 / 517 | 14 |
| Edge, blank tab only | 414 / 758 | n/a | 21 |
| Chrome, blank tab only | 182 / 334 | n/a | 13 |

Browsers used a fresh temporary profile. A user with a browser already open pays less than the full browser figure.

**Proper run (60 s settle, median of 5 idle and 10 streaming samples):** only one target finished.

| Target | Idle | Streaming (highest working set) |
|---|---|---|
| Electron, `electron .` | 165 / 401 | 197 / 365 (217) |

**OPEN PROBLEM, investigate first.** The proper run failed twice at the packaged build: the app's server answered at start,
then refused connections after the idle wait. Cause unknown (crash, exit, window closed, or harness fault; not checked).
The short run of the same build worked. The laptop zip is this build, so **do not run the laptop test until this is explained.**

Caveats: private working set leaves out shared GPU memory; this PC's graphics driver differs from a no-card laptop;
the fake stream is not a real model's speed.

Verdict so far: dev wrapper idle is well under the 400 MB target on this PC. No verdict for the packaged build or the laptop.
No fallback (Node single executable) is indicated yet. If it is ever needed, note the browser rows above: a browser tab is not automatically lighter.

## Trial B: can a Store (MSIX) app get the user Ollama?

### Proven by running (unpackaged, this PC)
- Developer Mode is **off** (no values under `HKLM\...\AppModelUnlock`). Nothing was changed.
- `https://ollama.com/download/OllamaSetup.exe` downloaded: 2,108,669,680 bytes in 19 s.
- `node trials/msix/test.mjs`: official installer accepted (Valid, `Ollama Inc.`); unsigned file, one-byte-altered copy
  (HashMismatch) and `node.exe` (valid, other publisher) rejected.
- An unsigned `.appx` of the wrapper builds. electron-builder's bundled `makeappx` does not start here (side-by-side error);
  the already-installed Windows SDK one works via `ELECTRON_BUILDER_WINDOWS_KITS_PATH`.

### Not run
- The installer was never opened, so the three launch methods (`explorer`, `powershell`, `direct`), the package-identity
  check and the 127.0.0.1 check after launch are written but **untested**.
- Nothing was run packaged. The MSIX was not installed.

### From Microsoft docs (read, not proven)
- **Virtualization** ([behind the scenes](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes)):
  new files under AppData and HKCU writes go to a private per-package store. So the app downloads to Downloads, not `%TEMP%`,
  and the installer should not run inside the package.
- **Child processes** ([UpdateProcThreadAttribute](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)):
  `..._BREAKAWAY_ENABLE_PROCESS_TREE`: "The process being created will create any child processes outside of the desktop app
  runtime environment. This behavior is the default". That reads as: grandchildren break away, direct children may not.
  Community reports say children inherit identity. Hence the `powershell` (grandchild) and `explorer` (shell launch,
  undocumented) methods and the `GetPackageFullName` check to decide between them.
- **Manifest alternative** ([flexible virtualization](https://learn.microsoft.com/en-us/windows/msix/desktop/flexible-virtualization)):
  disabling write virtualization needs the restricted `unvirtualizedResources` capability. Not used.
- **Loopback** ([IPC](https://learn.microsoft.com/en-us/windows/apps/develop/communication/interprocess-communication)):
  full-trust packaged processes "can communicate over loopback using ordinary socket or HTTP APIs"; no capability or exemption.
- **Store policy** ([version 7.20](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies), published 2026-09-15, effective 2026-10-22).
  I found no clause that names downloading and launching a third-party installer, either way.
  - 10.2.4: "Your product may depend on non-integrated software (such as another product, module, or service) to deliver its
    primary functionality if you disclose the dependency at the beginning of the description in metadata."
  - 10.2.3: "your product must not offer to install secondary software that is not developed by you and does not enhance the
    functionality of your product."
  - 10.2.2 forbids changing described functionality "through any form of dynamic inclusion of code".
  - 10.1.5 lists what a product "may ... enable acquisition of" (own Store products, add-ons); a reviewer could read it narrowly.

Recommendation so far: plausible but unproven. Disclose Ollama at the top of the listing, download only on a click, verify the
signature, launch outside the package. Certification is the only real answer on policy.

## To resume
1. Explain the packaged-app exit (run `node trials/memory/harness.mjs electron-packaged`; watch the window and exit code).
2. Full memory run: `node trials/memory/harness.mjs` (about 10 minutes, leave the PC alone, no builds alongside).
3. Rebuild the zip (`npm run dist` in `trials/memory`): **the current zip predates `Get-model.cmd`**, which the test sheet uses.
4. Verify `Measure-memory.cmd` end to end with its message boxes (only its `-Once` sampling has been run).
5. Unpackaged launch test: `node trials/msix/get-ollama.mjs explorer` (then `powershell`); close the installer on its first
   screen, do not click Install. The downloaded installer is in `%TEMP%\spud-trial-dl`; set `SPUD_DOWNLOAD_DIR` to it,
   or delete the folder (2 GB) to reclaim space.

Rebuild the MSIX (from `trials/memory`, PowerShell):

```powershell
$env:ELECTRON_BUILDER_WINDOWS_KITS_PATH = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64'
npx electron-builder --config ../msix/builder.json --win appx --x64 --publish never
```

## Needs the owner's yes (not done): run the packaged half
This turns on Developer Mode (a Windows setting) and installs a test package for your user.

1. Settings > System > For developers > **Developer Mode: On** (asks for admin).
2. Normal PowerShell, in `trials\memory`:
```powershell
$kit = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64'
$layout = "$env:USERPROFILE\spuddeck-msix-layout"
& "$kit\makeappx.exe" unpack /p ".\dist-msix\SpudDeckTrial 0.0.1.appx" /d $layout
Add-AppxPackage -Register "$layout\AppxManifest.xml"
```
3. Start "SpudDeck MSIX trial" from Start. In the "Get Ollama (trial)" box press each "Open via ..." button; close the
   installer on its first screen each time. Results go to `Downloads\spuddeck-msix-trial.txt`. Want `"package":"none"` and,
   with Ollama running, an API version.
4. Undo:
```powershell
Get-AppxPackage SpudDeckTrial | Remove-AppxPackage
Remove-Item -Recurse "$env:USERPROFILE\spuddeck-msix-layout"
```
   Then turn Developer Mode back off and delete the log and installer from Downloads.

No certificate is involved. (An alternative without Developer Mode is `Add-AppxPackage -AllowUnsigned` from an admin
PowerShell; it needs a special publisher value in `builder.json` first:
[unsigned packages](https://learn.microsoft.com/en-us/windows/msix/package/unsigned-package).)
