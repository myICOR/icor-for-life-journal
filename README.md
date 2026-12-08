# ICOR Journal

**Beta.** ICOR for Life 3.0 is in beta: it shows how the ICOR methodology works in Obsidian, and it will change as we learn. An update can bring breaking changes; before a breaking update touches your notes, ICOR for Life tells you what changes, makes a backup and waits for your OK.

**Works best with the ICOR for Life folder.** ICOR Journal is part of the ICOR for Life suite, and it is built for the free ICOR for Life folder: the scaffold with the folders, the schema, the templates and the AI instructions the plugins share. Get it at [myicor.com/obsidian](https://myicor.com/obsidian). In a vault without that folder, some features won't find what they expect, and things may not work as this README describes.

**Your journal, as a journal you want to open.**

Journal entries in a vault are just notes in dated folders: easy to write,
hard to look back on. This shows them the way a journal should: by month,
with the picture you took, your own words and who and what they are about.

Part of the [ICOR for Life](https://myicor.com/obsidian) suite.

## What it is for

- **Cards by month**, newest first: the entry's picture, its title, your own
  words (the `## Original Text`), the people, topics and projects it links
  to, its date, words and mood.
- **A prompt for today**, the first thing under the title, with another one
  a click away; "Write about it" starts an entry with it.
- **Insights**, in a quiet card below the prompt: your streak, entries, words
  and days journaled this year, and this week as dots.
- **Pinned entries** stay at the top: pin one with the pin on its card, the
  pin at the top of the entry itself, or the command "Pin or unpin this
  entry". The pin is the entry's own `pinned: true` property, so plain
  Obsidian shows it as a checkbox.
- **Search and filters** by Pinned, the ICOR four (interaction, note, thought,
  milestone) and photos, and a **calendar** that shows the days you wrote and
  filters to one.
- **On this day**, in the right sidebar's Context tab: what you wrote on the
  same date in earlier years (from today, or from the entry you are reading),
  then two entries from before, and Show me another.
- **Entry**, beside it in Context: a click on an entry card shows its people,
  projects, what it is about, its other links and its words. The arrows move
  the selection; a double-click or Cmd+Enter opens the entry.
- **The Journal beside your daily note**, in the daily page's side: the
  entries of that day you wrote somewhere else (an entry made in the note
  itself is in the note), "Write an entry" for that day, and one quiet line
  when you wrote on the same day in an earlier year.

## Getting started

Open the journal from its icon in the left ribbon, or with the command
"Open the journal". Start an entry with the plus at the top of the journal
(or N), "Write about it" under the prompt (or W), or the commands "New
journal entry" and "Write about today's prompt".

There is no dialog first: a new entry opens at once, in a new tab (from the
journal) or in an empty tab, as `YYYY-MM-DD_untitled` in the journal folder,
with the cursor in its title line, "What is it about?". Type what it is about
and press Enter (or leave the title, or press Tab): the words are kept in the
entry's `title`, word for word, and the file is renamed to
`YYYY-MM-DD_<first words>` (whole words only, never ending on a small word
like "with"; the date never changes). Enter moves the cursor under Original
Text, Tab to the first property. The type starts as Note (Interaction when
a person is linked) and shows as one quiet value under the title: click it for
a menu of the four types, or use the arrow keys or I, N, T, M. People, topics, projects and the Key
Element are properties to fill in when you like. Esc right away, or closing an
entry you never touched, puts it in the trash, so nothing empty is left
behind; an entry with one word, a link or another kind is always kept. ICOR
Objects makes its journal entries through the Journal too. The Journal needs
no other plugin to write an entry.

It reads every note with `type: journal` in its properties, wherever it is in
the vault, so the entries you already have show up straight away.

## Settings

- **Start here**: **Show a prompt for today**, **Week starts on Monday**, and
  **On this day**, from today or from the entry you are reading.
- **Opening**: **Open entries in a tab**, **Open on start**, and the shared
  **Open the sidebar when I select something** (one value for every ICOR
  plugin).
- **Advanced** (folded): **Use another folder**, where new entries go. The
  default is the journal folder in the vault's `_System/schema.json`
  (`02 Journal` in ICOR for Life 3.0), so you never need to set it; a vault
  without one uses the journal folder it has. A vault that still has an older
  journal folder (`03 Journal`, or the Inner World one of 2.x) keeps its
  journal there until the vault's folders are renamed. Pick a folder from the
  list; "↺ Default" goes back to the schema's.

## What it touches

- **Reads** your journal notes and the pictures they embed, through
  Obsidian's own vault and metadata cache.
- **Writes one new note** when you start an entry, in the journal folder
  (`02 Journal/YYYY/MM/YYYY-MM-DD_<title>.md` by default), from
  the ICOR journal template, and
  creates the month's folder if it is missing. It never changes or deletes a
  note you already have.
- **Changes one property** when you pin or unpin an entry: `pinned: true`
  is added, or removed.
- **Reads `_System/schema.json`** for the journal's folder and colour, when
  the vault has one, and again when it changes.
- **Its own settings**, in the plugin's folder.

**It makes no network connection and starts no process.**

## Good to know

- **Desktop and mobile.**
- **Its colour** is the journal type's colour in the schema: Input's blue.
  It is light, not paint: the streak card's icons, the calendar's dots, a
  lit pin. With the INKLINE theme set to Gradient, the cards carry depth.
- **For other plugins**: `app.plugins.plugins["icor-for-life-journal"].api`
  has `version`, `entries({from, to, pinned, type})` (each entry's path,
  date, type, title, pinned, linked people and projects as paths, and Key
  Element), `streak()` (`{current, longest}`) and `newEntry({text, type,
  links, prompt, date, open})`, which makes the entry at once (no dialog) and
  gives back its path as soon as the file exists, and `open({date, path})`: the
  journal, the journal at one day (YYYY-MM-DD), or one entry; it gives back
  whether it opened. Nothing else needs it.
- **The vault's structure** (the schema, a note's type, the journal folder
  and its colour) is read through the ICOR kit, a copy of ICOR Objects'
  `kit/` in `src/icor-kit/`: never edit it there; sync it from ICOR Objects
  (`node kit/sync.mjs <this repo>`).
- **Beta.** If something looks off, open an issue.

## Development

`npm run gate` runs the typecheck, the build, the lint and the tests.

## Part of the ICOR for Life suite

ICOR Journal is one of the plugins of [ICOR for Life](https://myicor.com/obsidian): your life and work in Obsidian as plain markdown, organised by ICOR (Input, Control, Output, Refine). Each plugin works on its own. Together they work best, because they share one structure for your notes, one look and one place for your AI.

- [ICOR Objects](https://github.com/myICOR/icor-for-life-objects): your notes as connected objects, each of the right type in its folder.
- **ICOR Journal** (this plugin): your journal entries as a calm journal you can browse.
- [ICOR Planner](https://community.obsidian.md/plugins/icor-for-life-planner): your week on one board, with tasks, starred email and calendars.
- [ICOR Agents](https://community.obsidian.md/plugins/icor-for-life-chat): a chat panel and bots that work from your vault.
- [ICOR Connect](https://community.obsidian.md/plugins/icor-for-life-connect): your myICOR membership inside your vault.
- [ICOR Canvases](https://community.obsidian.md/plugins/icor-for-life-canvases): ink, nested canvases, and where every note sits on them.
- [ICOR Focus](https://community.obsidian.md/plugins/icor-for-life-focus): a map of where your attention goes.
- [ICOR Outliner](https://community.obsidian.md/plugins/icor-for-life-outliner): lists that behave like an outline.
- [ICOR PDF Annotation](https://community.obsidian.md/plugins/icor-for-life-pdf-annotation): highlights on a PDF as notes in your vault.
- [ICOR Scratchpad](https://community.obsidian.md/plugins/icor-for-life-scratchpad): a floating scratchpad behind a shortcut you pick.
- [ICOR SQLite Viewer](https://github.com/myICOR/icor-for-life-sqlite-viewer): the SQLite databases in your vault, read-only, with dashboards.
- [ICOR Terminal](https://community.obsidian.md/plugins/icor-for-life-terminal): a real terminal inside your vault.
- [ICOR Interface](https://community.obsidian.md/plugins/icor-for-life-interface): the vault's look in one place, drawn by the INKLINE theme.

They are made for the ICOR for Life vault, which sets up the folders, the note types and the AI they share. Get it, and learn the ICOR way, at [myicor.com/obsidian](https://myicor.com/obsidian).

## Licence

Source available, not open source: this plugin is under the [PolyForm Shield License 1.0.0](LICENSE), held by Paperless Movement, S.L. (myICOR).

In plain words:

- **Use it for anything**: privately, at work, in your business, free of charge.
- **Change it** for your own use, and share your changes with the people you help.
- **Don't build a competing product or service on it**: no plugin, app, suite, course or coaching service, free or paid, that does what ICOR for Life or myICOR does. Coaching and setting up ICOR for Life for others is part of the myICOR membership.

Versions released before 0.7.2 stay under the MIT License, as they were published.

The licence covers the code only. "ICOR", "ICOR for Life", "myICOR" and "Paperless
Movement" are trademarks of Paperless Movement, S.L.; a fork needs its own
plugin id and name.

Contributions come in under the same terms as the project, the PolyForm Shield License 1.0.0, with a DCO sign-off on every commit.
