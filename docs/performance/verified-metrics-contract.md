# Verified Performance Metrics Contract

Status: proposed contract, version 1.0.0. This document does not claim that a producer or CI gate is implemented.

## Purpose

Provide a machine-readable boundary between measurement producers and the performance-budget checker. A metric is eligible for a production budget only when its source, collection method, unit, environment, timestamp, and commit provenance are recorded.

## Required provenance

- Exact 40-character Git commit SHA and workflow run ID.
- UTC timestamps for the run and each metric.
- Measurement environment and runtime.
- Metric name, numeric value, explicit unit, and source kind.
- Collector identity and a human-readable collection method.

## Metric source policy

Allowed source kinds are deliberately narrow: Web Vitals, Lighthouse, browser Performance API, Vite/Rolldown bundle manifest, and Node Performance API. Synthetic component-render timings from jsdom/Testing Library must not be represented as production browser or user-experience metrics.

## Unit policy

- `ms`: duration.
- `bytes`: byte size; producers must not silently mix compressed and uncompressed sizes. If both are needed, publish distinct metric names.
- `count`: count of discrete items.
- `score`: tool-defined score with its tool and method documented.
- `percent`: percentage on a 0–100 scale.

## Gate requirements (not yet implemented)

A future producer and CI integration must:
1. Generate this artifact from actual build/browser measurements, not hard-coded fixtures.
2. Validate it against `schemas/performance-metrics.schema.json`.
3. Verify the artifact SHA equals the checked-out commit and run ID matches the current workflow.
4. Reject missing metrics, unknown names, invalid units, empty arrays, stale timestamps, and unapproved sources.
5. Compare only metrics whose unit and aggregation match the budget definition.
6. Fail closed when collection or validation fails, while preserving the raw artifact for diagnosis.

## Important limitation

JSON Schema validates shape, not truth. A structurally valid artifact can still contain fabricated or incorrectly collected values. Producer tests, provenance checks, and review of collection code remain mandatory.
