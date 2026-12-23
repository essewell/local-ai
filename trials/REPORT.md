# Step 1 packaging trials: report (2026-12-23)

Test machine: Windows 11 desktop, 8-core CPU, 32 GB RAM, NVIDIA 12 GB card. **A fast desktop is not proof for a laptop.**
Electron 45.8.2, electron-builder 26.18.0. No model was loaded.

## Trial A: memory

Server unchanged, fake Ollama (endless stream), fake GPU. MB of private working set / committed private bytes, summed over
all processes, median after a 60 s settle (5 idle and 10 streaming samples). Judge against private working set.

| Target | Idle | Streaming | Idle processes |
|---|---|---|---|
| Electron, packaged | 76 / 173 | 97 / 194 | 4 |
| Electron, `electron .` | 74 / 170 | 97 / 193 | 4 |
| Edge tab + `node server.js` | 301 / 523 | 300 / 541 | 13 |
| Chrome tab + `node server.js` | 171 / 334 | 185 / 347 | 9 |
| Edge, blank tab only | 130 / 257 | n/a | 9 |
| Chrome, blank tab only | 122 / 243 | n/a | 8 |

Figures move between runs: an earlier run of `electron .` idled at 165, and short runs of the packaged build at about 105.
All are far under the 400 MB target on this PC. Private working set leaves out shared GPU memory, and a PC with no graphics
card draws differently. The laptop decides.

### "The app stopped answering after sitting idle"

- In a soak with logging, two packaged apps both quit at minute 6 with exit code 0. Each log shows `window closed`,
  `focused=true`, `inputIdle=0s`: the window was closed from the keyboard or mouse. That quits the app, as designed.
- An earlier soak today quit the same way (exit 0, minute 19) after answering every minute until then; its log was not kept.
- The two original failures left no trace (no Windows crash record, no script that stopped it). A closed window fits them,
  but is not proven. Four further full 60 s runs of each Electron target passed.
- No app fix was needed. The trial now logs why it quits (`spuddeck-trial.log` in its data folder).

Fixed along the way, both in `measure.ps1`: an app that had closed was reported as **0 MB** (reads as a pass), and the
"processes" line printed the number of samples.

`node trials/memory/verify-measure.mjs` runs `Measure-memory.cmd` from the zip with its message boxes, including the
app-closed case. `Get-model.cmd` is in the zip but was not run (it downloads 4.3 GB; the tag exists in Ollama's registry).

## Trial B: can a Store (MSIX) app get the user Ollama?

**Not answered yet.** Everything below ran unpackaged; the question is about the packaged app.

### Proven by running (unpackaged, this PC)
- The official installer downloads (2,108,669,680 bytes) and passes the signature check. An unsigned file, a copy with one
  byte changed and a validly signed file from another publisher are all rejected.
- It opens to its first screen via `explorer` and via `powershell`, with no package identity; closed with Cancel/Exit both
  times. The installed Ollama was not changed. `direct` was not run.
- With an Ollama server running, the app's check reaches 127.0.0.1:11434.
- The `.appx` builds (needs the Windows SDK's `makeappx`, see below). It was not installed.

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

## Rebuild

In `trials/memory`: `npm install`, `node node_modules/electron/install.js`, `npm run dist`. For the MSIX (PowerShell):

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
