---
type: decision
subsystem: [ordering,planning]
status: draft
release: A
sources: ["[[Original Draft PRD]]", "[[Discovery and Decisions]]", "[[Solver Packaging Spike]]"]
updated: 2026-10-03
---
# Dimension Units and Precision

- **Decision:** Partly settled. Every dimension declares a supported unit and is normalized to millimeters; original value and unit are preserved; missing or unknown units, non-finite or non-positive values, and values unsafe at solver precision are rejected. Sheets, kilograms, length and pieces are distinct typed units. **Open:** the canonical decimal precision and tolerance for dimensions and kerf, so that conversion, solver integer scaling and layout validation agree; and a realistic trim and kerf profile. Zero trim and zero kerf is an explicit demo simplification.
- **Solver constraint** ([[Solver Packaging Spike]]): PackingSolver's guillotine mode takes integer lengths. Scale every length by one fixed factor that matches the canonical precision (×10 for 0.1 mm). Round item sizes **up** and sheet sizes **down**, so a scaled layout can never look better than the real one, and validate in the same scaled units.
- **Original decisions:** 6, 68, 69
- **Date:** 2026-09-29
- **Rationale:** Never infer units from a bare number.
- **Affects:** [[Order Import]], [[Typed Quantity]], [[Cutting Profile]]
- **Revisit when:** before claiming machine-ready layouts.
