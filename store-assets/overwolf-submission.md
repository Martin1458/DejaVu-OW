# Overwolf submission — DejaVu - OW (v0.5.5)

## A short summary of your app's purpose

DejaVu remembers the players you meet in Overwatch. During a match, an in-game overlay lists the lobby with the people you've met first: how many times you've played together, when you last met and on which side, the heroes they played, your win/loss record with and against them, and your kills and deaths against each other. A desktop History window shows your play sessions and matches, every player you've met with your notes and tags, and your data settings. Everything is stored on your PC and nothing is uploaded. An optional DejaVu+ subscription adds a smart overlay, role and group stats and colour themes.

## Is the app intended for private/public use?

Public

## Which framework is your app developed on?

Overwolf Native (Overwolf WebApp: HTML/JS, manifest_version 1)

## Which games does your app support?

Overwatch 2 (Overwolf game ID 10844)

## Are any of those games developed by Riot

No. Overwatch 2 is developed by Blizzard Entertainment.

## Please link your Discord username

TODO

## If your app has a Discord channel, please share the invite link (make sure the Expiration is set to "Never")

TODO, or leave blank

## Please link your Overwolf account's Email

martintrasak@gmail.com  <!-- confirm this is the email on the Overwolf dev account -->

## Instructions for each window/tab

> Paste the block below into the text field. It is under the 2000-character limit.

```text
DejaVu has 3 windows (Onboarding, Overlay, History) and a background page. There are NO ads or ad containers anywhere in the app.

1) ONBOARDING (onboarding.png)
Opens the first time Overwatch starts with the app running. Pick the full or compact overlay and what DejaVu saves (Basic/Full), then click "Start playing". It comes back on each game launch until then.

2) IN-GAME OVERLAY (overlay.png)
A small badge in the bottom-right corner shows the Alt+J hotkey. When a match starts, the overlay opens with players met before first: games together, last met, heroes, K/D and W/L. New teammates share one line. Alt+J switches between the overlay and the badge. In your first match everyone is new; play a second match to see repeat players. Clicks pass through to the game unless dragging is on in Settings.

3) HISTORY (sessions.png)
Alt+H in game, or launch from the Overwolf dock/library. Tabs: Sessions (graph and list), Matches (filters, both teams), Players (search, sort), Stats (DejaVu+ role and group stats; free users see them locked).

3a) PLAYER DETAILS (player-notes.png)
Click any player. Tags and a note (saved automatically, shown in the overlay next match), record, recent matches, other names, "Forget this player".

3b) SETTINGS (settings.png)
Gear icon in History. Sections: Saving, Overlay (full/compact, columns, dragging), Game modes, Data (backups, export, import, clear), Hotkeys.

3c) DEJAVU+ (the DejaVu+ button)
The subscription panel: plans, smart overlay options, colour themes and the badge.
```

## Screenshots matching the instructions

Upload these from `docs/assets/`:

| # | File | Matches section |
|---|------|-----------------|
| 1 | [onboarding.png](../docs/assets/onboarding.png) | 1) Onboarding |
| 2 | [overlay.png](../docs/assets/overlay.png) | 2) In-game overlay (full layout) |
| 3 | [overlay-compact.png](../docs/assets/overlay-compact.png) | 2) In-game overlay (compact layout) |
| 4 | [sessions.png](../docs/assets/sessions.png) | 3) History |
| 5 | [player-notes.png](../docs/assets/player-notes.png) | 3a) Player details |
| 6 | [settings.png](../docs/assets/settings.png) | 3b) Settings |
| 7 | [stats.png](../docs/assets/stats.png) | 3) History, Stats tab with DejaVu+ |

![Onboarding](../docs/assets/onboarding.png)
![Overlay](../docs/assets/overlay.png)
![Compact overlay](../docs/assets/overlay-compact.png)
![Sessions](../docs/assets/sessions.png)
![Player details](../docs/assets/player-notes.png)
![Settings](../docs/assets/settings.png)
![Stats](../docs/assets/stats.png)

