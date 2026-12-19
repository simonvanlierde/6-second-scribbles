# Privacy

Before the Ink Dries has no accounts, no analytics and no ads. This page lists what the game keeps, where, and for how long.

## In your browser

The game sets no cookies. It keeps a few things in your browser's local storage, so a page reload or a dropped connection does not throw you out of a game:

- `gameState`: your name, language, colour, the code of the last room you joined, and a few game settings.
- `player_id` and `rejoin_key`: two random codes. The server uses them to know that a reconnecting page is still you.
- `drawingState` and `guessingState`: your drawing or guesses for the round you are playing, so a reload does not lose them.
- `ds:theme` and `ds:sound-enabled`: light or dark mode, and sound on or off.

Your name and language reach the server only when you join a game. To remove all of this, clear the site data for 6ss.duinlab.nl in your browser.

## On the server, while a room is open

The server holds each room in memory: the players' names and colours, the drawings and the guesses. Everyone in the room sees these during the game. You join a room with its code or link. Quick play also sends strangers into public rooms. A room is private unless Quick play made it or the host makes it public.

A copy of the game state goes to Redis, the server's short-term store, so a server restart does not end a game. That copy holds the random player codes, languages, guesses and scores, but no names or drawings.

About five minutes after the last player leaves, the server deletes the room, its drawings and its Redis copy. Redis also saves a snapshot of its store to disk, so a deleted room can stay in that file for up to an hour, until the next snapshot. After that, only the log lines below are left. The word lists in the database hold no player data.

To stop one network from opening too many rooms, the server counts the rooms each network opens in a minute, and each open room remembers the network that opened it. Both use your IP address, or the first half of an IPv6 address.

## Server logs

The logs help to find bugs and stop abuse. They hold:

- web requests: the page asked for, your browser's name and version, the country Cloudflare places you in, and your IP address shortened to its network (the first three parts of an IPv4 address, the first three groups of an IPv6 address);
- room codes and random player codes, never names, drawings or guesses;
- one line per game started and finished, with the number of players and rounds and the language, and no names, codes or addresses.

Each service keeps at most three log files of 10 MB. New lines overwrite the oldest ones.

## Cloudflare

All traffic reaches the server through a Cloudflare tunnel, so Cloudflare handles your connection before the game does. See [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/). The game loads no Cloudflare scripts and no other outside scripts or fonts.

## Drawings you save

When you save or share a drawing, the image goes to your own device or to the app you pick. The game does not upload it anywhere.

## Questions

Open an issue on [GitHub](https://github.com/simonvanlierde/6-second-scribbles/issues), or mail <code@duinlab.nl>.
