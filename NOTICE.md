# NOTICE — Cloud4Mac

Cloud4Mac is a modified version of **Music Party**, and is distributed under the
same licence, the **GNU Affero General Public License, version 3 only**
(`AGPL-3.0-only`). The full licence text is in [`LICENSE`](LICENSE).

## Upstream

| | |
|---|---|
| Project | Music Party |
| Copyright | © tabidachinokaze |
| Source | https://github.com/tabidachinokaze/music-party |
| Licence | AGPL-3.0-only |
| Base commit | `fcab14d` — *Add AGPL-3.0-only license and English README* |

Cloud4Mac takes that work, renames it, and adds the changes listed below. Nothing
in this fork removes or narrows any right granted by the upstream licence.

## Changes made in this fork

Per §5 of the AGPL, this is the record of modification. There is no separate
change log for every line; the git history of this repository is the detailed
record, and this section names the substantive work.

**Renaming and packaging**

- Application name, bundle identifier (`io.github.ky1e1337.cloud4mac`), DMG
  layout, tray and system-menu labels, window title, and all user-facing strings
  in en / zh-CN / zh-TW / ja.
- Automatic-update feed now points at this repository instead of upstream, so a
  build of Cloud4Mac does not offer Music Party releases.
- One-time migration of the previous `Music Party` user-data directory, so an
  existing signed-in session survives the rename.

**Two-person listen-together rooms**

Upstream implements the *multi-match* room protocol. Cloud4Mac adds the older
two-person protocol (`/api/listen/together/*`), which upstream did not handle:

- Room detection, shared playlist, members and chat.
- A playback state machine (`src/renderer/src/duo-room.ts`) translated from
  **Enji** (`MCDFsteve/Enji`, `modules/enji/core/src/together.rs`, MIT, © its
  authors). Its behaviour is pinned by the reference client's own test cases in
  `tests/duo-room.test.ts`.
- Real-time command delivery over the existing NIM chatroom connection, with the
  2-second poll retained as the fallback.
- Track switching, pause/resume, and seeking in duo rooms.

**Features added alongside the room work**

- A profile page (listening statistics and play rank).
- A song-comments panel, including posting and deleting your own comments.
- A shared-listening stage on the now-playing page.

## Third-party components

See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and [`licenses/`](licenses/)
for the full list. The ones that matter most for redistribution:

- **Music Party** — AGPL-3.0-only, © tabidachinokaze (upstream of this work).
- **folium-mod-music-party** — AGPL-3.0-only, © tabidachinokaze. The chat
  composer, private notices and member recommendations are adapted from it.
- **Enji** — MIT. The two-person room state machine is translated from it.
- **lx-music-desktop** — Apache-2.0, © lyswhut. The desktop lyric window's
  click-through approach (lock = ignore mouse events, plus main-process cursor
  polling so a control corner stays reachable) follows its implementation. No
  code is copied; the technique is reimplemented against this app's IPC.
- Fonts (Archivo, Geist, Inter) — SIL OFL 1.1.
- anime.js, Overlayscrollbars — MIT.

## What you must do if you redistribute this

The AGPL is not the MIT licence; it has obligations that survive your own
modifications:

1. Ship this `LICENSE`, this `NOTICE`, and `THIRD_PARTY_NOTICES.md` with every
   copy and every binary you distribute.
2. Publish the complete corresponding source of the version you distributed,
   including your own changes. A GitHub repository at the URL the binary reports
   satisfies this.
3. Keep the copyright notices in the source files. They identify the upstream
   authors and are not decoration.
4. Do not add restrictions on top. A build that refuses to run without a paid
   key, or that hides the source, is not AGPL-compliant.

## Not affiliated

Cloud4Mac is an unofficial client. It is not produced, endorsed or supported by
NetEase, by tabidachinokaze, or by the Enji authors. "网易云音乐" and "NetEase Cloud
Music" are trademarks of their respective owners and are used here only to
describe interoperability.
