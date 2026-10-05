---
type: decision
status: draft
release: A
sources: ["[[First Demo PRD]]", "[[Original Draft PRD]]"]
updated: 2026-09-29
---
# Role Switch Presentation

- **Decision:** Open: how the demo presents switching between fictional roles. Neither confers real authorization. *Visitor isolation is settled:* the demo runs on the staging environment, apart from prod ([ADR 0014](../../docs/adr/0014-staging-and-prod-environments.md)), and all data is scoped by workspace. Release A shares one demo workspace with a reset command, and per-visitor sandboxes come before release C ([ADR 0015](../../docs/adr/0015-workspace-scoped-data.md)).
- **Date:** 2026-09-29
- **Rationale:** The public demo needs no credentials, but one visitor must not disrupt another.
- **Affects:** [[Role]], [[Demo Experience]]
- **Revisit when:** before release C.
