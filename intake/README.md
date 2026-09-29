# Production Operations — Document Set

**Created:** 29 September 2026  
**Original draft:** [production-operations-prototype-prd.md](../production-operations-prototype-prd.md) — preserved unchanged as the full working draft and historical source.

| Document | Use it for | Status |
| --- | --- | --- |
| [First Demo PRD](01-first-demo-prd.md) | Product outcome, release scope, user journey, numerical demo and acceptance | Proposed scope; a few choices explicitly open |
| [Discovery and Decisions](02-discovery-and-decisions.md) | Why the project exists, hypotheses, current decision summary and complete historical decision transcript | Working record |
| [Domain and Workflows](03-domain-and-workflows.md) | Business vocabulary, roles, inventory/production transitions and invariants | Derived specification |
| [Technical Specification](04-technical-specification.md) | Architecture boundaries, ledger/events/solver contracts and verification gates | Proposed engineering design |
| [Original draft](../production-operations-prototype-prd.md) | Detailed discussion, edge cases and unchanged decision history | Original working draft |

## Reading order

Begin with the First Demo PRD to decide what to build. Consult Domain and Workflows when implementing business rules, then Technical Specification for a starting design. Use Discovery and Decisions to understand why a choice was made. The original draft retains fuller edge cases and historical wording.

## Document rules

- Product scope and acceptance live in the First Demo PRD. A technical detail does not expand a release by itself.
- Business invariants live in Domain and Workflows; proposed implementation methods live in Technical Specification.
- New decisions get a dated entry with status and affected release in Discovery and Decisions. Do not silently revise history.
- If these summaries conflict with the original, identify and resolve the conflict before implementation. The original is the historical source; a later explicit decision can supersede it.
- Keep fictional data and demo role switching clearly labeled. This set is not a claim of production readiness.
