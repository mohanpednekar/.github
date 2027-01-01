# Puzzle game rules

Product rules every one of my puzzle games follows, so each one is described once. The
[Game Constitution](GAME_CONSTITUTION.md) sits above this file. A game's own `CLAUDE.md` or `AGENTS.md` holds
what only it has (file names, code seams, extra modes) and may be stricter, never weaker. A mode where a rule cannot apply,
such as an untimed one, says so there, and a rule a game does not meet yet is listed there as a gap.

## What each game owns

Name, colours, artwork, story and progression theme, puzzle catalogue, the name of its hint currency, product
and ad IDs, saves and release admission. Sharing a rule or a library never shares any of these.

Shared mechanics and app behaviour belong in [puzzlecore](https://github.com/Mohan-Pednekar-Studio/puzzlecore).
A game that needs something another game already does moves it there instead of writing it again. A game that
cannot depend on a part yet keeps its copy until it can.

## Board controls

- Tools every mode allows, competitive ones included, go **under the board**: Undo, Erase, Notes, paint and
  mode toggles. They cost nothing.
- Anything that helps, costs hint currency or an ad, or is barred in competition goes **at the top**: Hint,
  Check, Reveal.
- Undo, Erase and overwriting are the same act. Taking back the latest entry or move is free, again after
  every new move. Taking back earlier ones adds 1 second of time, then 2, and so on, and that count carries on
  for the whole game. Notes and crosses add nothing. Undo and Erase never cost currency.
- Check says how much is wrong and what taking it out would add, then the player chooses.
- **How to play** is beside the title, one tap away, and opens by itself the first time a player meets a puzzle
  type. **Restart** sits next to it in solo play, with a destructive confirmation.

## Clock

- A clock never starts by itself, except in a live multiplayer round. A solo clock starts with the player's
  first move.
- A reopened game, or one returning from the background, an ad or How to play, stays paused with its board
  hidden until the player taps Resume (or takes the Hint or Check they asked for).
- The time is its own pause button and looks like one.

## Haptics and sound

- One shared vocabulary of events. App code never calls a platform haptic API directly.
- Every new or changed interaction gets a decision; "none" is valid but deliberate.
- One solve, one celebration, sized to how rare it is.
- Haptics and sound each have a switch in Settings. Sound respects the Silent switch and mixes with other
  audio; Reduce Motion reduces celebrations.

## Layout

- The same routes, actions, identifiers, clock and balances survive rotation and window resizing.
- From 700 points wide, cards, lists and pushed pages use two columns. A board sits beside its controls only
  when the window is also wider than it is tall. Extra width shows more, or shows it bigger, never a
  stretched phone row.
- Accessibility text sizes fall back to one column with scrolling.

## Progression, streaks and achievements

- Higher difficulties are earned through play.
- A daily streak is hard to lose by accident: missed days can be covered or repaired, and freezes are earned,
  never sold. Each game says what finishes a day.
- Every achievement can be earned free. Achievement IDs never change.
- Old puzzles never change: dailies and packs are rebuilt from their seeds, so a generator change keeps the old
  path and starts the new one on a day nobody has played.

## Hints, ads and purchases

- A hint costs one unit of hint currency unless a purchase the player made includes it; showing the rest of a
  hint already paid for is free.
- Ads are rewarded video the player chooses. No banners or pop-ups.
- Real ad IDs go only into a production build; every TestFlight build uses test IDs.
- Purchases follow Article IV of the Constitution.

## Reminders

Opt-in from Settings only, never a first-run prompt. At most one passive alert a day, between 09:00 and 20:00
local time, default 18:30. No urgency, payment or repeated messages. A separate opt-in may add a wrist tap to
that same alert.

## Puzzles and wording

- No new puzzle type or pack merges without a clearance row (name status, mechanics, content origin, sources,
  decision) in the game's docs.
- Player-facing names are generic, original or attested traditional names; a registered puzzle brand appears only in a plain-text credit.
- Rules text, histories and art are written by us; levels are generated, never copied.
- Player-facing text says *Today*, *Daily* or *daily challenges*, never "dailies".

## Tutorials and dev mode

- Tutorial practice is separate: it never changes the wallet, unlocks, stats or saved puzzles, apart from a
  starter gift granted at most once.
- Dev tools exist in internal builds only, new progression features add their controls in the same change, and
  player behaviour never depends on them.
