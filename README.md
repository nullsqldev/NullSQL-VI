<p align="center">
  <img src="nullsql/readme/banner.gif" alt="NullSQL, a custom launcher and engine build based on VODKA" width="100%">
</p>

<p align="center">
  <b>VODKA, taken much further.</b><br>
  A new launcher, new in-game menus, new shaders and the tools VODKA doesn't have.
</p>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/badge/Download-Final%20V1-a855f7?style=for-the-badge" alt="Download Final V1"></a>
  <img src="https://img.shields.io/badge/Based%20on-VODKA%200.9.2-1a1a1a?style=for-the-badge" alt="Based on VODKA 0.9.2">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-1a1a1a?style=for-the-badge" alt="Windows 10 and 11">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-1a1a1a?style=for-the-badge" alt="GPL-3.0"></a>
</p>

## What is NullSQL?

VODKA runs the game on PC. **NullSQL starts from VODKA 0.9.2, keeps everything it does, and builds on top of it.**

It sets the game up for your PC, shows what slows it down, repairs common errors for you, and adds a full menu inside the game. You don't need to install VODKA first.

<p align="center">
  <img src="nullsql/readme/launcher.gif" alt="A tour of the NullSQL launcher" width="860">
</p>

## What NullSQL adds

| | VODKA 0.9.2 | NullSQL Final V1 |
|---|:---:|:---:|
| Everything in VODKA 0.9.2 | ✅ | ✅ |
| New launcher design with a home page | | ✅ |
| **AutoConfig**: settings chosen for your PC in a few questions | | ✅ |
| **Repair**: finds errors in your logs and fixes them | | ✅ |
| **Monitor**: live temperatures, load and memory | | ✅ |
| **Performance**: compare your play sessions | | ✅ |
| **Gallery**: your in-game screenshots (F12) | | ✅ |
| **Discord** status that follows the game | | ✅ |
| **NullSQL Mod Menu** (F2) | | ✅ |
| **Quit Game** in the pause menu | | ✅ |
| Redesigned F9 and F10 menus | | ✅ |
| Extra lighting and sky shaders on NVIDIA | | ✅ |
| Frame generation up to x7 | | ✅ |

## In the game

### F2: NullSQL Mod Menu

<img align="right" src="nullsql/readme/menu-f2.gif" alt="The NullSQL Mod Menu" width="330">

Seven categories, on keyboard or controller:

- **Player**: god mode, stamina, health and more
- **Wanted level**
- **Weapons**: infinite ammo, explosive or fire bullets, damage
- **Vehicle**: indestructible, engine power, grip, turbo, autopilot, speedometer
- **Teleport**: your map marker and well-known places
- **World**: weather and time
- **Camera**: free camera

Your choices are saved. The menu is in French for now.

Don't want it? Turn it off in **Mods → NullSQL extras**.

<br clear="right">

### F10: settings without leaving the game

<p align="center">
  <img src="nullsql/readme/f10.png" alt="The F10 settings menu" width="860">
</p>

### F9: what your PC is doing

<img align="right" src="nullsql/readme/f9.png" alt="The F9 performance display" width="270">

- FPS, 1% lows and frame time
- What limits your FPS right now, and what to change
- GPU, CPU and RAM load
- Where your video memory goes
- Shader preparation

Press F9 at any time to show or hide it.

<br clear="right">

## The launcher

<table>
  <tr>
    <td width="50%"><img src="nullsql/readme/settings.png" alt="Settings page"><br><b>Settings</b>: presets, with the video memory they need</td>
    <td width="50%"><img src="nullsql/readme/mods.png" alt="Mods page"><br><b>Mods</b>: profiles, updates and extras</td>
  </tr>
  <tr>
    <td width="50%"><img src="nullsql/readme/monitor.png" alt="Monitor page"><br><b>Monitor</b>: your PC, live</td>
    <td width="50%"><img src="nullsql/readme/repair.png" alt="Repair page"><br><b>Repair</b>: what went wrong and how to fix it</td>
  </tr>
</table>

<sub>The pictures come from the real interface, filled with sample data. The numbers are not benchmarks.</sub>

## Install

1. Download the zip from the [latest release](../../releases/latest).
2. Extract it anywhere outside `Program Files`.
3. Run `vodka-launcher.exe` and pick your game folder.
4. Press **Play**.

The launcher downloads DLSS, FSR and XeSS if they are missing. The first launch takes longer while the shaders are prepared.

**You need** your own copy of the game, Windows 10 or 11, and an NVIDIA RTX or AMD RX 6000 or newer card with at least 8 GB of video memory.

## Keys

| Key | Action |
|:---:|---|
| **F2** | NullSQL Mod Menu |
| **F9** | Performance display |
| **F10** | Settings |
| **F12** | Screenshot |

## Credits

Based on [VODKA](https://git.gtahub.st/skuza/vodka), under the [GPL-3.0](LICENSE). Every project used here is credited, with its license, in [`nullsql/licenses`](nullsql/licenses).
