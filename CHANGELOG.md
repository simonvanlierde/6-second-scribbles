# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project aims to
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Upgrade notes

- Before deploying, check that `POSTGRES_PASSWORD` in `backend/.env.prod` is not `password`, or the backend will not start. If it is, change the password in the running database first, because Postgres reads `POSTGRES_PASSWORD` only when it creates its volume: run `docker compose exec database psql -U postgres -c '\password postgres'` (with your `POSTGRES_USER` if it is not `postgres`), then put the same password in `backend/.env.prod`. Recreate the cache container (`just up-prod` does) so it picks up the memory cap; Redis saves its snapshot on shutdown, so saved rooms come back.
- Deploy the frontend and backend together. Refresh any open game tabs. The WebSocket contract changed: a join must carry a rejoin key, and the room state carries the server's clock. The word decks changed (Japanese readings), so reseed with `seed_data --overwrite` after the deploy, as in [DEVELOPMENT.md](DEVELOPMENT.md#deploy); until then a reading typed in kana does not score for a card written in kanji.
- The deploy runs a migration that drops the `users` table, and with it every guest account. It is one way: a downgrade brings back the empty table, not the rows. To keep a copy, dump the table before deploying: `docker compose exec -T database sh -c 'pg_dump -U "$POSTGRES_USER" -Fc -t users "$POSTGRES_DB"' > users.dump`. The `-T` keeps the binary dump intact, and the single quotes let the container fill in its own user and database names. Before you roll back to an earlier release, run `docker compose run --rm database-migrations alembic downgrade 907e5f7a53ee` while this release is still checked out: the earlier release does not know this migration, so its migrations stop and the backend does not start. Rooms saved in Redis by the release before still load. The old `session:*` keys in Redis are no longer read and expire on their own within 30 days.

### Added

- The home page says what the game is in one line under the tagline: get a category, scribble as many of its words as you can before time runs out, then guess your friends' drawings. Free, no sign-up. Link previews use the same sentence. How to play on the home page no longer names a fixed number of seconds; in a room it shows the room's time.
- A [privacy page](docs/privacy.md) lists what the game keeps, where and for how long. The About dialog and the README link to it.
- For contributors: the backend logs an anonymous line when a game starts and when it ends (player and spectator counts, rounds, room language, outcome and length; no names, ids, addresses or room codes), so the number of games played can be counted from the logs. [DEVELOPMENT.md](DEVELOPMENT.md#deploy) has the command.
- After an update that changes how the game talks to the server, an open page shows "A new version is ready" with a Reload button, instead of quietly missing updates. It never reloads by itself, so a drawing in progress is safe. Screen readers read the message out once when the banner appears.
- When the game cannot reconnect, a "Connection lost" banner with a Retry button appears. The game also reconnects by itself when your device comes back online or you return to the tab.
- The About dialog now starts with links to the maker's site, the source code and the MIT licence.
- Hosts can pick a room preset in the lobby: Quick (3 rounds, 45 seconds), Classic (5 rounds, 60 seconds) or Relaxed (3 rounds, 90 seconds, easy words). The steppers stay for custom values.
- A fat marker, a fourth brush size that is easier to draw with on a phone.
- Tap a drawing to see it full size, while guessing or on the results wall. Your typed guesses stay as they were, and Esc or the close button takes you back.
- The lobby has an invite button. On a phone it opens the share sheet with the room link; elsewhere it copies the full link. A host who is still alone sees it as the main action.
- How to play opens from the lobby and from the join page, with the room's drawing time and a line on who wins.
- Round results show each drawing's category and what its guesser typed, with a tick on each guess that scored. The end-of-game gallery shows the same under every drawing. Nothing is shown before guessing ends, and rejoining during round results brings back the same screen.
- Spectators now watch the whole game: how many players have finished, the drawings as they come in and while they are guessed, the round's drawings at the results, and the winner, final standings and every drawing when the game ends.
- The join page says what you are joining: the game's logo and name, the room code, whether the room is in the lobby or mid-game, and what happens next. On a computer the name field has focus straight away. A room link that is wrong or expired offers Create room next to Back.
- A reaction on the round results wall now floats up from that drawing on every screen. With reduced motion on, only the count goes up.
- Save game sheet, on the final results, turns the whole game into one image: the date, the final standings, and every round's drawings with their categories, words and guesses, including the drawings of players who left. A long game is split over a few images. On a phone it opens the share sheet; if the sheet took too long to make for the phone to allow that, the button turns into Share game sheet for one more tap. Elsewhere it downloads. It is made on your device and never uploaded.
- Final results name the crowd favourite: the drawing that got the most reactions over the game, shown with its reaction count. Tied drawings all win, and there is none when nobody reacted. A reaction counts once per person per emoji, drawings that more people reacted to rank first, and reactions to your own drawing do not count.
- The host can pause round results to look at the drawings longer, and press Next round to move on. A pause lasts at most 2 minutes, then the next round starts anyway. Everyone sees one countdown, in the header, set by the server, so a rejoining player sees the time that is really left, and the last round's results no longer count down from 15 while the final results arrive after 5.
- Spectators can react to the drawings on the round results wall, and everyone sees their reactions float up. Spectators also see the crowd favourite at the end of the game. Only players' reactions pick the crowd favourite.

### Changed

- Create room now makes a private room: Quick play no longer sends strangers into it. The host can still make it public in the lobby. Quick play rooms stay public. Vote kicks run only in public rooms, so in a new private room only the host can remove a player. When the host opens or closes the room, every player and spectator sees the change at once, so the vote kick button shows only when a vote kick can run.
- For contributors: server log lines name players by their id only, never by name. A rejected WebSocket message is logged without the values it carried.
- The game has its own name, Before the Ink Dries, with the tagline "Is that a horse?", translated into every language. The name stays in English. The home page and the About dialog say it is inspired by Six Second Scribbles by Hazel Reynolds (Gamely Games). The address stays 6ss.duinlab.nl.
- Two players with the same name in a room now get told apart: the second "Sam" joins as "Sam 2", the third as "Sam 3", and everyone, that player included, sees the numbered name. A player who reconnects keeps the name they had. Names that look blank or hide text (only spaces, invisible characters, or characters that flip the text direction) are refused or cleaned, and a name has at most 20 characters, also when you change it in Settings. The join page and Settings say when a name has no letter, number or symbol. Names in Thai, Hindi, Persian, Japanese, Chinese, Korean and other scripts keep their marks and joins, and emoji such as 🧑‍🎨 and flags stay whole.
- Round results open on the drawings: each one big, with what was on the card next to what its guesser typed. Highlights, points and standings follow below. On a phone each drawing gets the full width.
- Shared game links show a new preview card: a cat scribbled on the game's own canvas, with the timer at 6. Chat apps pick up the new card instead of a cached old one.
- Guessing fits short phones. Submit and the field you type in stay on screen, the drawing keeps a usable height, and each field shows its number. Placeholder text has more contrast.
- Joining a room is easier on a phone. The room code field types capitals and no longer autocorrects, and its placeholder fits on a 320 px screen. The name field has one label. Join stays active with an empty name: pressing it says "Enter your name to join" under the field and puts the cursor there.
- English buttons and headings use sentence case ("Create room", "Round 2 results"). Dutch says "Doe mee" on the join buttons, and German and Italian use plainer words for vote kick, sound and the shock reaction.
- Disabled buttons look flat and dashed instead of faded, so their labels stay readable. The host's Kick player button is now a quieter red outline.
- The red, green and orange pens use colour-blind-safe shades, so players with red-green or blue-yellow colour blindness can tell every pen apart. The white pen stays.
- Joining or reconnecting to a room downloads the room's drawings once instead of twice, so a game in its last rounds loads faster on a slow phone connection.
- For contributors: each checkout gets its own dev Compose project (`6ss-dev-<folder>`, was `6ss-dev`), and `POSTGRES_PORT`, `REDIS_PORT`, `BACKEND_PORT` and `FRONTEND_PORT` move the dev ports, so two worktrees can run `just dev` or `just test-e2e` at once. `just test-e2e` no longer tears down the dev stack and no longer reuses a server it finds on the port unless `PW_REUSE=1`. Remove the old stack with `docker compose -p 6ss-dev down -v`. See [DEVELOPMENT.md](DEVELOPMENT.md#parallel-checkouts).
- For contributors: CI now fails on unformatted backend code (`ruff format --check`), runs the frontend jobs when the root lockfile, `pnpm-workspace.yaml`, `package.json` or `biome.jsonc` change, and runs CodSpeed only on pull requests that touch the backend. The integration job runs only `tests/integration`. Trivy (now 0.77.0) and betterleaks (now v1.10.1, as in the hook) come from `ci/images.Dockerfile`, which Dependabot bumps.
- For contributors: backend unit tests no longer reach a database. A running dev Postgres is left alone: the startup cleanup of old guest accounts used to send its `DELETE` there. New tests cover the client IP that rate limits count, through Caddy in the CI image check too, and every room action a non-host, spectator or unjoined connection must not take.
- For contributors: the generated `ServerEventSchema` and `ClientEventSchema` are now `z.discriminatedUnion("type", …)`, so the browser checks an incoming message against its own variant only, not all 30. A variant whose `type` is not a literal or repeats another variant's type makes the schema throw on first use. Benchmark: `pnpm exec vitest bench --run --reporter=verbose src/generated/__bench__` in `frontend/`.
- For contributors: `just check-contracts` now also checks client events against `origin/main`. A change the new server would reject from a page still open on the old bundle (a newly required field, a removed event type, a tightened bound, a narrowed type or a changed pattern) fails the check until `PROTOCOL_VERSION` is bumped. See [contracts/README.md](contracts/README.md).
- For contributors: `just check-contracts` no longer asks for a `PROTOCOL_VERSION` bump when a server-event field stops being nullable or loses a union branch (`X | None` to `X`): a page open on the old bundle accepts the narrower field. The same change in a client event still needs a bump.
- For contributors: every player in `room_state`, `player_joined`, the gallery and the round highlights now always carries `color`, and the frontend shows that colour instead of working one out from the player ID. It keeps a placeholder colour only until the server has sent one. `PROTOCOL_VERSION` is 2, so a page open across this update offers a reload.

### Removed

- Guest accounts. The game no longer creates an account and a 30-day session cookie on every visit, and no longer stores your name and language on the server. Your browser already kept both, and the private rejoin key it keeps next to your player ID is what protects your seat and host role when you reconnect. `GET /api/me` and `POST /api/auth/guest` are gone, and so are the `AUTH_GUEST_*`, `AUTH_SESSION_TTL_SECONDS` and `SESSION_COOKIE_NAME` settings: remove them from `.env` files.
- For contributors: the local patch to `@sveltejs/vite-plugin-svelte` and the `deepmerge` override in `pnpm-workspace.yaml`. Version 7.3.3 merges its options with its own function instead of `deepmerge`, which had a security advisory, and option arrays still replace instead of concatenating, as the patch made them.

### Fixed

- The game no longer freezes for a moment when the drawing time runs out. On a slower phone a busy drawing could stop the screen for half a second while it was saved; it is now saved in the background.
- On a slow connection a room link showed a blank page while the room screen downloaded. It now shows the logo and "Loading…".
- If the room screen could not download (offline, or a tab left open across an update), the page stayed blank. It now says so and offers Retry.
- Clicking Create Room twice before the server answered opened two rooms. It now opens one.
- On a small phone the drawing canvas could shrink to nothing: on a 320 × 568 screen it was 0 px tall. It now keeps at least 260 px, and the list of prompts scrolls in its own box.
- If your device's clock ran ahead of the server's, a round could end the moment it started.
- Players who had the game open during an update could get stuck: once the new server sent something the old page did not know, that page ignored the round results and the final scores, and could not catch up after reconnecting. From this release on, an open page skips what it does not know and keeps playing. Pages opened before this release still need a refresh after the update.
- After a deploy, a tab that was still open on the old release could ask for one of its files and get the start page back, which the browser then cached in place of the file. The server now answers "not found" for a missing file.
- A dialog no longer closes when you click inside it, and messages that pop up stay visible above an open dialog.
- A short guess no longer earns a point for a longer word that starts with it: "pine" no longer matches "pineapple", and one long guess no longer matches every word.
- In Japanese, guesses that differ only in voicing marks, such as ガラス (glass) and カラス (crow), no longer count as the same answer.
- Saving a drawing from the final results works on phones. It opens the share sheet, where you can save the image or send it on; other browsers download the PNG. The save button now sits below each drawing instead of on top of it.
- Opening a room link right after a new version goes live no longer risks a blank page. The browser now checks for a fresh copy of the page on room links too, not only on the home page.
- A drawing or guesses submitted while the connection drops are no longer lost. They are sent once the game reconnects. A player who reloads after finishing a drawing now sees it as submitted instead of a blank canvas with Finish.
- Japanese guesses typed as the kana reading now score for cards written in kanji: じてんしゃ or ジテンシャ counts for 自転車 (bicycle). 139 Japanese cards gained their reading as an accepted answer.
- Japanese guesses now score whether they are typed in hiragana or katakana, in half-width katakana, or in full-width letters: ねこ matches ネコ, ｶﾗｽ matches カラス, and ｃａｔ matches cat. Kana that differ only in voicing, such as ガラス and カラス, still count as different words.
- A room no longer loses its host when everyone drops at once, for example in a wifi blip. The old host gets the role back when they return; if they don't, the first player back takes over after a few seconds.
- A room's settings, privacy and host now survive a server update, also for a lobby where nobody has done anything for more than five minutes. Before, such a private room came back as a new public room.
- One player could slow down every game on the site by flooding their room with reactions or with drawing messages full of extra data. The server now checks every game message, accepts a round drawing only as an image while that player is still drawing, and drops messages a player sends faster than the game ever needs.
- The "Room code" label on the invite page and the spectator screen is now readable in dark mode. All three room code chips (lobby, invite page, spectator screen) now share one design.
- For contributors: a `start_game` without `drawingTimeLimit` now gets 60 seconds of drawing on the server too, the time every client already showed. Before, the server switched to guessing after 30 seconds. The game's own lobby always sends the time, so players saw no difference. The defaults live in `backend/app/rooms/rounds.py` and a test checks them against `frontend/src/config/gameConfig.ts`. `add_player` now refuses a join by raising `JoinRefusedError(code, message)`, so another error inside it no longer reaches the player as "room full". The join error codes and messages are unchanged.
- For contributors: the end-to-end axe check now also scans the invite page, the room-not-found page, the spectator screens and the final results, on a phone in dark mode as well as on a desktop in light mode.
- A friend who opens the room link just as a round starts now watches that round, then gets a Join room button when it ends. Before, they were stuck on "Connecting…".
- The browser's Back button now leaves the room, as the Leave button does. Before, you stayed in the room in the background, so the others waited on your drawing and you kept the host role.
- A player who lost the connection across the end of a round now gets that round's drawings in the final gallery, and no longer sees the previous round's drawing or prompt when they come back in a later round.
- Leaving a room or being kicked no longer switches the game back to the browser's language. If a language fails to load, the game stays in the current one instead of failing silently.
- On short phones, such as an iPhone SE in Safari, the drawing round opened with the canvas below the screen, so you had to scroll before you could draw. The canvas now starts in view: the prompts sit in one row of chips that scrolls sideways, and the tip about ticking them off moves into the prompt card.
- A game now ends when fewer than two players are left, instead of making the last player sit through empty rounds. When a round ends with one player connected, or the last other player leaves or is kicked, the final results say "Not enough players to keep going". A player whose connection only drops can still come back before the round ends. A right guess at the drawing of a player who left now scores, and a game no longer gets stuck on the round results when the next round's words fail to load.
- "Ready for next game" on the final results now counts. The host's Play again shows how many players are ready, for example "Play again (2 of 3 ready)", and starts the next game straight away with the same settings. "Back to lobby" takes everyone to the lobby to change the settings first.
- On a 320 px phone the round number no longer slides under the timer during a round. The mute button moves into Settings on screens that narrow, and your score in the game header is larger and at full contrast.
- The settings gear on the Game over screen sits in the header instead of hanging over its bottom edge.
- An open dialog now holds the page behind it still, so scrolling in Settings or the drawing viewer no longer moves the game underneath.
- Join with an empty or mistyped room code now says so straight away, instead of first asking a new player for their name.
- A link to a page that doesn't exist now says so when it takes you to the home page.
- The About dialog closes with Close instead of Confirm, and its links say that they open in a new tab.
- Buttons and fields keep their hand-drawn corners when they have keyboard focus.
- A player who left during a round now keeps that round's drawing in the end-of-game gallery for everyone. Before, only a page that reconnected or watched as a spectator listed it, and without a name. Their round highlight and their row in the round results show their name instead of "Unknown", and the gallery and highlight keep the colour they played with.
- For contributors: the `/__ds` design-system page is routed only by the dev server and shows the package version. The `e2e` job no longer runs `a11y.spec.ts` and `overlays.spec.ts`; the `a11y` job still does.

### Security

- Rate limits now count all addresses in an IPv6 /64 network as one client, so one network cannot get around the limits on guest sign-ups and new rooms by switching addresses.
- A seat first joined without a rejoin key could be taken over by anyone who joined with its player id. Every join now needs a rejoin key.
- For contributors: Ctrl-C on `just dev` now stops the Vite server too.
- Redis has a memory cap of 96 MB. When it fills up, it drops the guest sessions that were idle longest, instead of growing until the container is killed and every saved room is lost with it. One network can now create at most 30 guest sign-ups a day.
- The backend refuses to start in production with the example database password `password`.

## [0.4.0] - 2026-11-11

### Upgrade notes

- Deploy the frontend and backend together. Refresh any open game tabs. The new WebSocket contract includes batched lobby strokes and player scores; older tabs cannot read these events.

<!-- cspell:ignore stroom jagody Reiniger Saiten Saiteninstrument -->

### Added

- An agreed [product brief](frontend/PRODUCT.md) and [roadmap](frontend/docs/roadmap.md): comfortable phone play, a shared reveal wall and device-exported keepsakes are the next milestone.
- Shared game links now show a drawing-themed preview image.
- For contributors: `just loadtest-ab <ref-a> <ref-b>` compares the capacity of two commits. It builds each one, drives both with today's load generator on pinned CPUs, alternates the runs, and prints the median and B/A ratio of p95 latency and backend CPU per step. The default, one step at 40 rooms, takes about five minutes. See [docs/capacity.md](docs/capacity.md).
- For contributors: CodSpeed benchmarks of the server's stroke path run on every PR and flag one that makes it slower. See [docs/capacity.md](docs/capacity.md).
- For contributors: an end-to-end axe check of the lobby, drawing, guessing and round results screens, in both colour schemes.

### Changed

- For contributors: the frontend now uses Svelte 5 and Lingui instead of Vue, Pinia and Vue I18n. Room links and the game rules stay the same.
- About 100 word cards in 10 languages accept better answers. Words a player would really type were added, such as Dom for cathedral in German and stroom for electricity in Dutch, and wrong ones were removed: Polish jagody (blueberries) from strawberry, German Reiniger (a household cleaner) from soap. A word that only names the strings, like German Saiten, is now the instrument family (Saiteninstrument). A language model suggested the changes; each was checked against the card's category and the deck's rules.
- **Breaking:** the lobby doodle now records each point as a position on the pad rather than in screen pixels, so a stroke lands in the same place on a phone as on a laptop. Before, a laptop player's strokes landed cut off or out of place on a smaller screen.
- Strokes are smoother, in the game and on the lobby doodle. A stroke now thins and thickens with the speed of your pen, like ink, and curves stay round instead of turning into short straight segments. Taps leave a dot.
- Doodle strokes reach the other players in small batches, every 50 ms, instead of one message per screen frame. Strokes can show up to about a tenth of a second later. A short, one-round load test reached about 200 rooms of 6 instead of about 60; [capacity limits](docs/capacity.md) explain what this does not cover.
- A pinned comparison at 40 rooms used about half the backend CPU per delivered stroke fragment as 0.3.0. The host was shared; [the measurements](docs/capacity.md#release-comparison-on-2026-11-10) include the ranges and workload.
- For contributors: pnpm now installs only package releases at least a week old, the same wait Dependabot already has. Updating the lockfile by hand no longer picks up a release from the past few days.

### Removed

- The Argos Translate machine translation of seed data is gone: the `db-translate` dependency group and Docker target, the `translate-seed` and `seed-auto` recipes, and the `ARGOS_MODELS_DIR` volume in the dev Compose file. Seed translations are now written and reviewed by hand. The game never used it at runtime.

### Fixed

- Restarting while a round is being scored now waits for scoring, then returns to the lobby without starting another round.
- Lobby taps now reach the other players and survive a resized drawpad, just like longer strokes.
- A new lobby stroke no longer disappears when it arrives while a clear is still reaching another player.
- Reloading a game restores the players' scores, including the final standings.
- A normal backend shutdown keeps saved rooms in Redis instead of deleting them. After a restart, interrupted games return to the lobby with the same room, settings and player identity bindings.
- The difficulty on the final results screen now follows your chosen language.
- Three word cards were never dealt because no category held them. Reading and sleeping are now in the Actions category. Clouds is gone: it duplicated the cloud card, which is already in four categories.
- If a category had no words in your language, your guesses were checked against its words in the category's default language, usually English, even when the room's language was available. They are now checked in the same language your own card falls back to: the room's, then the category's default, then English.
- A long session of doodling in the lobby no longer makes the page slower and slower: your browser now forgets the oldest strokes once the doodle reaches the size the server keeps.
- The server no longer turns players away once about 1,000 are connected. It ran out of open files, one per connection, long before it ran out of CPU.
- When the lobby drawpad changed size, for example when you rotated your phone, the other players' strokes disappeared from it.
- In French, the player count now uses the singular for zero, as French grammar does.
- If your device's clock ran slightly behind the server's, the drawing timer ended the moment a round started and your guesses were sent straight away.
- If everyone left the final results and someone came back, the room no longer returned to the lobby on its own, so only the host could start a new game.
- Your own avatar now shows the colour everyone else sees. When the colour you picked was taken, your header and settings showed your pick instead.
- Quick play no longer sends you to a room that will turn you away because too many players recently left it.
- The "wildest miss" highlight now reads a guess with the guesser's own language rules. It used English plurals, so a German "Eis" for "Ei" counted as a perfect match and could never be the wildest miss.
- For contributors: `just loadtest` measured nothing since 2026-10-18. The server rejected every stroke and game start the load generator sent, so each run reported zero deliveries.

### Security

- A replaced connection can no longer act as the player who reconnected or disconnect that player's new connection.
- Drawing and guess submissions now follow the server's deadlines, including when a delayed timer has not yet advanced the phase.
- A player can submit at most ten guesses for their assigned drawing. Modified clients can no longer try extra answers to increase their score.
- Each room now limits open connections and closes sockets that do not join or watch within ten seconds, so idle connections cannot accumulate without limit.
- Hosts can change game settings only in the lobby, so a modified client cannot change a running game's timers or rounds.
- For contributors: updated the test and commit-lint tooling to versions that fix known advisories in undici and fast-uri. The game itself does not ship these packages. An unused happy-dom install, also flagged, is gone from the lockfile.

## [0.3.0] - 2026-10-21

### Upgrade notes

- A migration drops six database indexes that duplicated unique constraints or were never queried. It drops them concurrently, so it takes no long table lock.
- The backend images run as uid and gid 1001 instead of 1000. Directories you bind-mount into the seed or translate containers must be writable by 1001; the dev Compose file runs the seed container as your own uid.
- `/api/health` now answers HTTP 503, with the same JSON body, while the database or Redis is unreachable. A monitor that reads only the status code now sees an outage; Compose marks the backend unhealthy after 60 to 90 s of it, and `docker compose up --wait` fails on a degraded stack.
- Rolling back to 0.2.x drops every open room: rooms saved by this release carry fields that 0.2.x refuses to load. The database has no new migrations since 0.2.1 and rolls back safely.
- The JSONB translations migration (`b2a7f484d1a9`) can no longer be downgraded. Restore a backup or re-seed instead.
- Migrations now give up after waiting 3 s for a lock or running one statement for 60 s, so a deploy cannot stall the backend that is still serving. Rerun the deploy if one gives up.
- The backend runs a single worker, and a network may hold at most 5 open rooms (`MAX_ROOMS_PER_CLIENT`).
- The `AUTH_REGISTER_*`, `AUTH_LOGIN_*` and `CATEGORY_MUTATION_*` settings are gone. Remove them from `.env` files.
- Deploy with `docker compose build --pull`, `docker compose pull --ignore-buildable`, then `docker compose up -d` (`just up-prod` does this), so base and service images pick up security fixes.

### Added

- A logo, favicon, and Apple touch icon.
- A `robots.txt` that keeps crawlers off the API, the WebSocket, room pages, and the internal design-system page.
- A Content Security Policy on the frontend: scripts, styles, fonts, and API and WebSocket calls are limited to the site's own origin.
- `seed_data` modes: `--append` adds only new categories, `--overwrite` updates the system categories and prompts in place to match the seed file, matched on slug and prompt key. IDs held by open rooms survive a reseed, translation fixes reach existing prompts, only entries removed from the seed file are deleted, and the category caches in Redis are cleared afterwards. A `database-seed` Compose service runs the seeder on demand.
- JSON access logs from the frontend's Caddy server, recording the real visitor IP behind the Cloudflare tunnel.
- End-to-end Playwright tests in CI, against Postgres and Redis.
- A WebSocket load test, `just loadtest`, and [docs/capacity.md](docs/capacity.md) with its result: about 80 rooms of 6 busy players on one backend under the production limits.
- CI builds the production images, starts the production stack and checks its health and hardening, and scans the images with Trivy. A weekly run fails on any new fixable high or critical finding. CI also fails when the models change without a migration.
- OCI labels (source, title, description, licence) on both images.
- Redis keeps its data in a volume, so logins and open rooms survive a recreated Redis container.

### Changed

- Screen readers hear which game phase starts, focus moves to its heading, and the browser tab shows the room screen and round. They hear "10 seconds left" once instead of no countdown.
- Button labels for screen readers follow your language; pen colours and brushes have names, and each reaction button says whose drawing it is for.
- Text follows your browser's font-size setting.
- The chosen pen and avatar colour show a check or an ink outline, so the blue outline only means keyboard focus.
- The frontend build pins corepack to 0.36.0 instead of the latest release.
- A finished game goes back to the lobby by itself 3 minutes after the final results, so a room whose host left can play again. Operators can change the delay with `FINAL_RESULTS_RESTART_SECONDS`. (The host's browser had a timer for this that never fired.)
- Spectators now see a game live, the moment something happens, instead of catching up every 2 seconds. A room takes up to 20 spectators, and they never count toward the player limit.
- Server logs no longer keep full visitor IPs: Caddy masks them to the /24 (IPv4) or /48 (IPv6) network, and the backend no longer writes its own access log or the visitor IP of each WebSocket connection. The About dialog now says what is stored and for how long.
- Production containers rotate their logs at 3 files of 10 MB each, so Caddy's access log, which holds visitor IPs, no longer grows without limit.
- Guest accounts are deleted once their login session has expired (30 days by default), on backend startup and once a day after that.
- **Breaking:** `seed_data` without a flag no longer replaces existing system categories. On a database that already has them it makes no changes; pass `--overwrite` for the old behaviour.
- The server only accepts room codes of 6 letters and digits, the kind it hands out. A WebSocket to any other code is closed before it can create a room, and the room status endpoint answers 422.
- The health endpoint and the OpenAPI document report the release version instead of a hardcoded 2.0.0.
- The frontend build image runs Node 26 on Debian trixie.
- Backend dependency updates.
- The backend turns each room broadcast into JSON once instead of once per player, which raises the capacity under the production limits from about 70 to about 80 busy rooms.
- `start_game` and `settings_update` broadcast the room's stored settings instead of echoing the client's message, so a partial settings change shows everyone the full settings.
- When a network already has too many open rooms or creates rooms too fast, Create room and Quick play say so and suggest closing one, joining a friend's room or waiting a few minutes, instead of "Please try again".
- Contract generation writes one JSON Schema file per direction instead of one per event, and no longer writes `contracts/room-events.json`. The committed contracts are `openapi.json` and the two files in `contracts/jsonschema/`.
- The frontend no longer depends on `@vueuse/core`.

### Removed

- The unused `POST /api/rooms/{room_id}/category-selection` endpoint. It needed no login, had no rate limit, and could return the whole prompt bank.
- The account system: `POST /api/auth/register`, `/login` and `/logout`, and the `argon2-cffi` dependency. No screen used them. Guest sessions are unchanged.
- The unused `GET /api/rooms/random`, `GET /api/categories` and `PATCH /api/me/preferences` endpoints.
- The unused `room_custom_categories_update` WebSocket event and `customCategoryIds` in `room_state`, and the demo account in the local seed data.

### Fixed

- Korean cards showed web-page text as names (for example "이름 *" for leg), Japanese cards included sexual slang, and every language had wrong, English or duplicate accepted answers. The deck is cleaned, and a test now fails on junk text, leftover English answers and an answer that matches two cards in the same category.
- In languages whose plurals do not add -s, a guess could score as another card: German "Eis" (ice cream) counted as "Ei" (egg). Plural endings now follow the guesser's language.
- A round could get stuck in the guessing phase when a reseed removed its category. Those guesses now score 0, and any other scoring error ends the round without points.
- A game where nobody scored crowned a champion; it now says there is no winner, and tied winners all show their avatars.
- The drawing hint was hidden behind the Finish button on laptop screens.
- After you sent your guesses, the guess panel could not be scrolled with the keyboard and lost focus.
- The game-over header showed "0 / 2 players ready".
- Polish player counts used the plural form for 5 or more players for 2 to 4 players as well.
- The loading spinners kept spinning when your system asks for reduced motion.
- About 450 word cards in nine languages had a wrong sense or a stray accepted answer (Italian "gate" for cake, Korean "presentation slide" for the playground slide); they now use the everyday word, and the Japanese footer credits Gamely Games again.
- The message for a room that briefly turns away new players, after many players left it in a short time, is translated into every language.
- A category without a translation in the room's language is now dealt in the next language it has, so the round still starts.
- Two players could get the same avatar colour. Colours are now unique within a room; a colour picked in settings is kept unless another player already has it.
- A second translation review fixed about 1,700 interface strings, categories and word cards across all 11 languages. Korean, Japanese and Chinese had the most; no word card holds leftover machine-translation debris any more. Production picks up the words after `seed_data --overwrite`.
- A translation review covered the 11 non-English languages. Wrong machine translations in category names, word cards and accepted guesses are corrected (Korean and Japanese had many), French uses "tu" throughout, and Korean uses the polite 해요체. Production picks up the new categories and words only after `seed_data --overwrite`.
- "Connecting…" and "Reconnecting…" were shown in English in every language. A test now fails when a language file misses a key.
- The player count on the room entry page reads "1 player in room", not "1 player", in every language.
- `auto_translate_seed_data` no longer refills an alias list that a reviewer emptied on purpose.
- After a round, guessers could wait forever on "Waiting for drawing…". The finished drawing was sent as a full-resolution PNG, often over 1 MB on a high-density screen, and the server drops messages over 64 KiB. Drawings are now scaled to at most 1024 px and sent as WebP (JPEG in browsers such as Safari that cannot encode WebP), stepping down until they fit. A player whose message is still too large sees an error instead of nothing.
- Creating a room from the home page failed in production: the backend redirected `POST /api/rooms` to an `http://` URL, which the browser blocked on the HTTPS site. The backend now trusts the forwarded scheme from Caddy.
- Rooms could split in production: the backend ran four worker processes, each with its own in-memory rooms, so a player could create a room on one worker and connect to another. It now runs a single worker.
- Production builds could bake a local `VITE_BACKEND_HOST` into the bundle, sending plain `http://` requests from the HTTPS page. The bundle now always derives the backend from the page's own address.
- The production Redis service now restarts after a crash or host reboot.
- Local `dev-*` and `down-clean` recipes no longer act on the production stack when `COMPOSE_FILE` points at it.
- The page language (`<html lang>`) now follows the chosen language instead of staying English, so screen readers read the text with the right voice and pronunciation.
- Rooms nobody ever joined, such as a created code left unused, and rooms restored from Redis after a restart never expired, so they piled up until the 500-room cap refused new rooms. Both now expire after the normal 5-minute empty-room TTL.
- Room-creation and login rate limits in production counted every visitor as one client: the backend read the last `X-Forwarded-For` entry, which Caddy filled with the Cloudflare tunnel container's address. Caddy now forwards the visitor's own IP.
- A restart dropped every saved room when a single one could not be read, for example a room saved by an older release. Unreadable rooms are now skipped one at a time and the rest are restored.
- A round started by the server's timer cancelled itself as it started: the round was not saved after it began, and the server's own drawing timer was never set. Rounds still moved on because each browser presses Finish when its timer runs out, but a player whose browser stayed connected without doing that, such as a locked phone, held the whole room in the drawing phase.
- In Safari the favicon lost its colours: Safari checks the `<style>` inside an SVG favicon against the page's Content Security Policy, which blocks inline styles. The favicon now has no `<style>`: a light and a dark SVG with fixed colours, picked by the browser's colour scheme.
- A browser set to Chinese (for example `zh-CN` or `zh-TW`) started in English, because only the base language `zh` was kept and the app has no plain `zh`. It now picks Simplified or Traditional Chinese from the browser's language tag.
- In dark mode the drawing canvas was dark, so the default black pen was nearly invisible, and drawings made in dark mode showed up as dark tiles for everyone else. The canvas is now light paper in both themes, so every drawing looks the same to every player. The white pen now draws in paper colour in both themes.
- In dark mode the lobby player list was unreadable: names sat on a light grey row, and the host's Kick player button had no background, so it showed only as faint white text. The list now uses the game's own cards, labels and buttons in both themes.
- On phones the settings button covered the round number and score in the game header. The header now leaves room for it.
- Red text, such as the stepper buttons, the Advanced Settings link, highlight labels and standings ranks, was hard to read in light mode. It now uses a darker red that is easy to read in both themes.
- In dark mode your own score in the standings and the name and detail on the yellow highlight card were pale text on yellow. They now use dark ink there.
- Every line uvicorn logged, such as startup messages, appeared twice in the backend log, once as plain text and once as JSON.
- In a short browser window on a laptop, the Finish button sat below the word card, out of view, until the player scrolled the card. It now stays at the bottom of the card column.
- Someone turned away because a room already had 20 spectators saw the server's English message whatever their language. The message is now translated.
- On a phone the Finish button sat below the screen during drawing, under the word list and the canvas. It now stays pinned to the bottom. Buttons that were small to tap on a touch screen (the lobby doodle colours and sizes, the settings steppers, Kick player and Advanced Settings) are now at least 44 px, and so are the words on the drawing card on larger screens.
- Scoring treated a guess differently on a second pass when an accent mark sat next to a space, and counted "s", "es" and "ing" as matches for each other.
- In dark mode the winner's name and the "Game stats" heading were unreadable on the results screen, the selected brush size showed no dot, the lobby's "Room code" label was faint, and drawing thumbnails had dark bars around them.
- The ready tick in the game header wrapped onto its own line.
- The home page "How to Play" and "About" links and the settings language picker were 40 px tall; they are now 44 px.

### Security

- The frontend container runs Caddy as an unprivileged user with every Linux capability dropped, instead of as root with `NET_BIND_SERVICE`. It still listens on port 80, so the Cloudflare tunnel needs no change.
- A player could replace another player's drawing on everyone else's screen by sending a stroke with that player's id, and a socket that had not joined could still relay strokes to the room. The server now drops strokes from sockets that have not joined and stamps each relay with the sender's own id.
- Any player could take over a guest's seat, and with it their score and prompts, by joining with that guest's player id, which every roster shows. The browser now keeps a private rejoin key next to its player id, and the server refuses a join for a known seat unless it carries the key the seat's first join used.
- Every player received everyone's prompts at the start of a round, so a player could read the answers from the network traffic. Each player now receives only their own card.
- A modified client could deal its own cards or force the guessing phase: the host-only `start_round` and `start_guessing` commands still worked, although the app never sends them. They are removed, together with the unused `round_complete` and `game_complete` client events, and rounds are now dealt by the server only.
- A refresh in the lobby released the player's seat, so someone else could claim their player id with a new rejoin key in the moment they were gone, and lock them out. The seat stays bound to its owner's key until they leave on purpose or are kicked; a room keeps these bindings for at most 40 departed players.
- During a Redis outage the backend wrote session ids, which work as 30-day login tokens, into its error log. It no longer logs them.
- One player could freeze the server for every room by filling the lobby drawpad: each room snapshot could grow to tens of MB. The shared doodle now keeps at most 20,000 points (the oldest strokes go first), names, ids and stroke styles have length limits, and each connection gets at most 5 full room snapshots per 5 seconds.
- One player whose connection stopped reading could hold up every message and timer in their room. A send now gives up after 5 seconds, and that player is disconnected so their browser reconnects.
- A player voted out of a public room, or removed by the host, could rejoin straight away. The room now refuses that player, and their account if they were signed in, until it closes.
- One visitor could fill all 500 rooms and lock everyone else out with "Server at capacity". A network may now hold at most 5 open rooms it created (IPv6 addresses count per /64); players and sockets are not limited, so a household on one Wi-Fi can still play together.
- The server now rejects game settings outside the lobby's limits (1 to 10 rounds, 15 to 180 s timers) with a protocol error. Before, a modified client could set a million rounds or a 1 s timer.
- A burst of throwaway joins could push out a guest's saved seat in the lobby and let someone else take it. Seats of players who left in the last 10 minutes are now kept; while 40 of them are held, new players are asked to try again in a few minutes.
- The frontend image moves to Caddy 2.11 on Alpine 3.23 and installs Alpine updates at build time, which fixes 6 critical and 93 high findings in its base. The backend image no longer contains pip or curl; its healthcheck uses Python.
- The Cloudflare tunnel image moves from a June build to cloudflared 2026.10.0, which fixes 17 high findings.
- Production containers run with read-only root file systems, no Linux capabilities and `no-new-privileges`; the database also gets `no-new-privileges` and a 512-process limit.

## [0.2.1] - 2026-07-06

### Added

- Accessibility checks in CI.
- Architecture, contributing, ADR, and changelog documentation.
- Late-joiner hydration for shared lobby doodles.

### Changed

- Hardened multiplayer room lifecycle, host migration, kick votes, timers, and WebSocket room-creation throttling.
- Improved guess scoring for non-Latin text, short fuzzy matches, duplicate guesses, and localized cache keys.
- Optimized shared drawpad sync by sending stroke deltas instead of full growing strokes.
- Simplified frontend game/drawing state and refreshed invite, lobby, settings, and spectator flows.
- Updated project tooling to Node 26 and pnpm 11.

## [0.2.0] - 2026-06-29

### Added

- Player reconnection support for dropped connections.

### Changed

- CI and documentation improvements.
- Dependency and GitHub Actions updates.

### Fixed

- Security patches across the backend.

## [0.1.0] - 2026-06-27

### Added

- Initial public release: a FastAPI + Vue 3 rewrite of the game with a
  hand-drawn UI, real-time multiplayer rooms over WebSockets, guest and
  registered accounts, locale-aware prompt categories, and a deployable
  Docker Compose stack.

[Unreleased]: https://github.com/simonvanlierde/6-second-scribbles/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/simonvanlierde/6-second-scribbles/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/simonvanlierde/6-second-scribbles/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/simonvanlierde/6-second-scribbles/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/simonvanlierde/6-second-scribbles/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/simonvanlierde/6-second-scribbles/releases/tag/v0.1.0
