# Installing SpudDeck on Windows

1. Open the [latest release](https://github.com/essewell/local-ai/releases/latest) and click the file named `SpudDeck-Setup-…exe`.
2. Open the downloaded file.
3. SpudDeck opens by itself when it's done. After that, start it from the Start menu or the desktop icon.

It needs Windows 10 or 11 and no administrator password. The first time you open it, SpudDeck checks your computer and walks you through getting the free pieces it needs.

## "Windows protected your PC"

You will probably see a blue box with this title. It appears for any new program that hasn't paid for a signing certificate, which SpudDeck hasn't yet. It does not mean Windows found anything wrong.

1. Click **More info**.
2. Click **Run anyway**.

If you'd rather not, don't. The whole source code is in this repository, and you can [run it from source](../README.md#for-developers) instead.

## The browser won't keep the download

Edge may say the file "isn't commonly downloaded". Point at the download, click the **…** button, choose **Keep**, then **Show more**, then **Keep anyway**.

## Removing it

Windows Settings → **Apps** → **Installed apps** → **SpudDeck** → **Uninstall**.

Your cards and chats are kept in case you come back. To delete them too, press `Windows` + `R`, type `%APPDATA%`, press Enter and delete the `SpudDeck` folder.

Ollama and the models are separate. Remove them from the same **Installed apps** list if you don't want them.

## Where things are

| What | Where |
|---|---|
| Cards, chats, history | `%APPDATA%\SpudDeck\data` |
| Files your cards write | `%APPDATA%\SpudDeck\workspace` |
| Log, if something goes wrong | `%APPDATA%\SpudDeck\spuddeck.log` |
