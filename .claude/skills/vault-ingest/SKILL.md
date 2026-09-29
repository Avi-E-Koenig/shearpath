---
name: vault-ingest
description: Distill source material into atomic notes in the Shearpath vault (`vault/`). Use when the user shares a file, URL or pasted text for the vault, drops files in `vault/inbox/`, or asks to ingest, digest or capture material; or when another skill needs to record knowledge in the vault.
---

# Vault Ingest

Turn source material into **atomic notes**: one idea per note, each traceable to its sources, each linked into the vault. New material updates existing notes; it never duplicates them.

Note types, frontmatter and templates live in [NOTES.md](NOTES.md). Read it before writing any note.

## Steps

1. **Gather.** Collect every source: the arguments given, pasted text, and every file in `vault/inbox/`. Read each one end to end; fetch URLs.
   *Done when* every source is read in full, or reported to the user as unreadable.

2. **Screen.** Shearpath is a public portfolio demo built on fictional data. Check each source for real company or employer data, customer or personal data, and credentials.
   *Done when* each source is marked clean or flagged. If any source is flagged, stop and ask the user before writing anything. Never copy credentials, even when the user approves the rest.

3. **Survey.** List the distinct ideas in the sources. For each, search the vault (`grep -ril` on key terms and likely titles) for a note that already covers it.
   *Done when* every idea is mapped to an existing note or marked new.

4. **Distill.** Write each new idea as an atomic note in its type folder; fold ideas that match an existing note into that note. When new material contradicts a note, keep both claims: add a `## Conflicts` entry naming each source, and don't pick a winner.
   *Done when* every idea from step 3 is in exactly one note.

5. **Record provenance.** Move the source files from `vault/inbox/` into a dated batch folder under `vault/sources/` (save URLs and pasted text there as files). Write one source note per source, linking to every note derived from it, and list the source in each derived note's `sources` frontmatter.
   *Done when* every derived note names its sources and every source note links to its derived notes.

6. **Register.** Link each new note from its type's index note (create the index, linked from `vault/_index.md`, if missing).
   *Done when* no new note is an orphan: each has at least one inbound link from an index.

7. **Commit and report.** Commit the changes with the message `Ingest: <source titles>`. Then report a table of notes created and updated, plus every conflict and flag.
