# NEXUS

A local Mac Mini companion panel for your iPad's Sidecar display.
Requires macOS and Node.js 18 or newer; use a currently supported Node.js LTS release. No npm dependencies or `npm install` step.

## Start in Dia

In Terminal, enter your `nexus` folder (for example, `cd ~/Desktop/nexus`), then run:

```sh
npm start
```

Open a second Terminal tab and run:

```sh
open -a "Dia" "http://localhost:3000"
```

Move the Dia window to your iPad's extended Sidecar display and enter full screen. The browser runs on your Mac. Ctrl+C in the server's Terminal tab stops NEXUS. If an older copy is already running, stop it first, start this copy, and reload Dia.

## Launchers and workspaces

There is one Dia launcher button. The launcher also includes Jump Desktop, Terminal, Finder, VS Code, GitKraken, and Music.

| Workspace | Apps opened, in order |
| --- | --- |
| Work workspace | Jump Desktop, Dia |
| Developer workspace | Terminal, Visual Studio Code, GitKraken, Dia |

Workspaces launch apps; they do not arrange windows or open a particular repository. Install each workspace's apps first. If a launch fails, the workspace stops at that app and displays the error; earlier apps may already have opened.

Application names and workspace commands are configured in `server.js`; launcher buttons are in `public/index.html`. Keep both files aligned when customizing.

## macOS application names

NEXUS uses `open -a` with the following app names:

| Button | macOS app name / bundle |
| --- | --- |
| Dia | `Dia` / `Dia.app` |
| GitKraken | `GitKraken` / `GitKraken.app` |
| VS Code | `Visual Studio Code` / `Visual Studio Code.app` |
| Jump Desktop | `Jump Desktop` / `Jump Desktop.app` |
| Terminal | `Terminal` / `Terminal.app` |
| Finder | `Finder` / `Finder.app` |
| Music | `Music` / `Music.app` |

App names were checked against installed macOS bundles and GitKraken's [Homebrew cask](https://formulae.brew.sh/cask/gitkraken). JavaScript syntax and launcher/workspace routing were verified with simulated launch commands. Native launches and Sidecar interaction still need checking on your Mac.

To check launch names on your Mac after installing the apps:

```sh
open -a "Dia"
open -a "GitKraken"
open -a "Visual Studio Code"
```

If macOS cannot find an app, check its name in Applications and move it there from its installer disk image. The browser is [Dia by The Browser Company](https://www.diabrowser.com/).

## Install GitKraken Desktop

If Homebrew is already installed:

```sh
brew install --cask gitkraken
open -a "GitKraken"
```

Alternatively, [download GitKraken Desktop](https://www.gitkraken.com/download), choose the Mac installer matching your processor (Apple Silicon for an M-series Mac Mini, Intel for an Intel Mac), open the DMG, and drag GitKraken into Applications. Launch it and complete sign-in. You can then use the GitKraken button or Developer workspace in NEXUS.

See the [official installation guide](https://help.gitkraken.com/gitkraken-desktop/how-to-install/) for current macOS requirements. These instructions install GitKraken Desktop, which is the app NEXUS launches.

## Local data and permissions

Apple Music controls may prompt for macOS Automation permission. App launching requires installed apps. Notes and snippets are stored in this browser's localStorage, unencrypted; data from a different browser does not automatically transfer to Dia. Use the same URL (`http://localhost:3000`) to retain the same local data. Do not store credentials or customer data.

The server listens only on loopback and accepts predefined actions with origin validation. This version does not support direct iPad network access.

## Get a copy from GitHub

```sh
git clone https://github.com/AreSayYoo/nexus-mac.git nexus
cd nexus
npm start
```

Then open `http://localhost:3000` in Dia. GitHub stores the project source and its committed history. Notes and snippets remain in your browser and are not backed up by this repository.

After editing your local copy, review and save changes with GitKraken, then push them to GitHub. Local edits are only backed up online after they are committed and pushed.
