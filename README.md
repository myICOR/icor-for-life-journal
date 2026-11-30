# ICOR Journal

**Your journal, as a journal you want to open.**

Journal entries in a vault are just notes in dated folders: easy to write,
hard to look back on. This shows them the way a journal should: by month,
with the picture you took, your own words and who and what they are about.

Part of the [ICOR for Life](https://myicor.com) suite.

## What it is for

- **Cards by month**, newest first: the entry's picture, its title, your own
  words (the `## Original Text`), the people, topics and projects it links
  to, its date, words and mood.
- **Insights**: your streak, entries, words and days journaled this year, and
  this week as dots.
- **A prompt for today**, with another one a click away; "Write about it"
  starts an entry with it.
- **Search and filters** by the ICOR four (interaction, note, thought,
  milestone) and photos, and a **calendar** that shows the days you wrote and
  filters to one.
- **On this day**, in the right sidebar: what you wrote 1, 3, 6 and 12 months
  before today, or before the entry you are reading.

## Getting started

Open the journal from its icon in the left ribbon, or with the command
"Open the journal". Start an entry with the plus at the top of the journal,
"Write about it" under the prompt, or the command "New journal entry".

It reads every note with `type: journal` in its properties, wherever it is in
the vault, so the entries you already have show up straight away.

## Settings

- **Journal folder**: where new entries go. The default is `03 Journal`; a
  vault that still has an older Inner World folder (`02 Inner World` from
  early 3.0, `04 Inner World` from 2.x) keeps its journal there until the
  vault moves.
- **Week starts on Monday**, **Show a prompt for today**, **Open entries in a
  new tab**, **Open the journal when Obsidian starts**.
- **On this day looks back from** the entry in view, or from today.

## What it touches

- **Reads** your journal notes and the pictures they embed, through
  Obsidian's own vault and metadata cache.
- **Writes one new note** when you start an entry, in the journal folder
  (`03 Journal/YYYY/MM/YYYY-MM-DD_<title>.md` by default), from
  the ICOR journal template, and
  creates the month's folder if it is missing. It never changes or deletes a
  note you already have.
- **Its own settings**, in the plugin's folder.

**It makes no network connection and starts no process.**

## Good to know

- **Desktop and mobile.**
- **With the INKLINE theme** set to Gradient, the journal is lit in the Input
  stage's blue.
- **Beta.** If something looks off, open an issue.

## Development

`npm run gate` runs the typecheck, the build, the lint and the tests.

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
