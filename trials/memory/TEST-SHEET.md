# Laptop memory test

Laptop: Windows, 8 GB RAM, no graphics card. You will type nothing into a terminal. Allow about 30 minutes plus download time.

1. Restart the laptop. Close your browser and other apps. Plug it in.
2. Install Ollama: go to https://ollama.com/download, download the Windows installer, run it.
3. Copy `SpudDeckTrial-0.0.1-win.zip` to the laptop. Right-click it, choose **Extract All**.
4. In the extracted folder, double-click **Get-model.cmd**. It downloads `gemma4:e2b-it-qat` (4.3 GB). Wait for "Done".
   - Windows may warn about an unknown publisher (this trial is not signed). Choose **More info**, then **Run anyway**.
5. Double-click **SpudDeckTrial.exe**. A window with cards opens. (Do step 4 before this one, or the cards will be missing.) Keep this window open until the test says Done: closing it quits SpudDeck.
6. Double-click **Measure-memory.cmd**. A box says "Step 1 of 2: IDLE". Click **OK** and leave the laptop alone for about 2 minutes.
7. A box says "Step 2 of 2: ANSWERING". Before clicking OK, in SpudDeck type `Write a very long story about a potato.` and press **Cast**. When words start appearing, click **OK** on the box.
   - The first answer can take a while to start while the model loads. Wait for words.
8. A box says "Done". The results are in **memory-results.txt** in the same folder.

## What the numbers mean

Look at the line **IDLE (private memory, MB): median**. It counts SpudDeck only, not Ollama or the model.

| Idle median | Result |
|---|---|
| under 400 MB | Pass |
| 400 to 600 MB | Borderline: your call |
| over 600 MB | Fail: we switch to the version that opens in your browser |

## Send back

- `memory-results.txt`
- If a box says SpudDeck closed during the test, send `spuddeck-trial.log` instead (the box shows where it is).
- One sentence: did the answer appear, and did the laptop feel usable while it was writing?

## Afterwards

Close SpudDeck and delete the extracted folder. SpudDeck's saved data is in `%APPDATA%\SpudDeckTrial` (paste that into File Explorer's address bar) and can be deleted. Keep or uninstall Ollama as you like.
