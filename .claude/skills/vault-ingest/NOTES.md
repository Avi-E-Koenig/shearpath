# Note Conventions

## Layout

Folders are by note type only. Subsystems are a frontmatter tag, never a folder.

| Folder | Type | Holds | Index note |
|---|---|---|---|
| `vault/inbox/` | — | Drop zone for raw material; empty after each ingest | — |
| `vault/concepts/` | `concept` | Domain terms and ideas: what something is, its rules, its edge cases | `Concepts Index.md` |
| `vault/decisions/` | `decision` | A question settled (or deliberately left open) | `Decisions Index.md` |
| `vault/reference/` | `reference` | External knowledge: libraries, algorithms, standards, prior art | `Reference Index.md` |
| `vault/sources/` | `source` | Original files, plus one source note per original | `Sources Index.md` |

Index notes sit in the vault root, next to `_index.md`.

## Naming and linking

- Title Case filenames, named for the idea (`Two-Sided Transfer.md`), not the source it came from.
- Link with `[[wikilinks]]` only. Link related notes inline where the relation is stated.
- Originals keep their filenames unchanged inside a dated folder named for the batch, so links between them keep working: `vault/sources/2026-09-29 Intake/01-first-demo-prd.md`. The source note sits in `vault/sources/`, is named for the document (`First Demo PRD.md`), and links the original by path: `[[2026-09-29 Intake/01-first-demo-prd]]`.
- A derived note's `sources` field links the **source note**, not the original.

## Frontmatter

Every note starts with:

```yaml
---
type: concept | decision | reference | source
subsystem: [inventory, planning]   # zero or more; omit for cross-cutting notes
status: draft | accepted | superseded
release: A | B | C | later         # concepts and decisions only; omit for framing notes
sources: ["[[First Demo PRD]]"]
updated: 2026-09-29
---
```

- `status`: `draft` unless the source states the idea as settled. `superseded` notes link to what replaced them and are never deleted.
- `release`: the earliest release that builds the idea; `later` if modeled but not scheduled. Omit for framing notes (premise, personas, risks, alternatives). Add the note to `Release Map.md` under its release.
- `sources`: every source that contributed. Append, never replace.
- `updated`: the date of the latest ingest that changed the note.

## Templates

### Concept

```markdown
# <Title>

<One-paragraph definition in the project's vocabulary.>

## Rules
- <Invariants and constraints.>

## Related
- [[...]]
```

### Decision

Follows the decision-log convention from the intake docs.

```markdown
# <Question, phrased as a title>

- **Decision:** <what was decided, or "open">
- **Date:** <YYYY-MM-DD>
- **Rationale:** <why>
- **Affects:** <releases, subsystems, notes>
- **Revisit when:** <trigger>

Supersedes [[...]] / Superseded by [[...]]
```

### Source note

Sits beside its original in `vault/sources/`.

```markdown
# <Source Title>

- **Original:** [[<batch folder>/<original filename>]] or <URL>
- **Ingested:** <YYYY-MM-DD>
- **Summary:** <two or three sentences>

## Derived notes
- [[...]]
```

## Conflicts section

Added to a note when sources disagree:

```markdown
## Conflicts
- [[Source A]] says <X>; [[Source B]] says <Y>. Unresolved.
```
