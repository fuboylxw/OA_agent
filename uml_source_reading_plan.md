# UML Source Reading Plan

Goal: Re-read the current repository source code and produce notes that can be converted into UML diagrams later. This is not a file inventory; every phase records module responsibilities, relationships, data flow, and UML implications.

## Phases

| Phase | Status | Scope | Output |
| --- | --- | --- | --- |
| 1 | complete | Workspace, package scripts, app entry points | Runtime/component map |
| 2 | complete | Prisma schema and migrations | Domain entity relationship notes |
| 3 | complete | API modules: controllers, services, providers | Backend component/class/sequence notes |
| 4 | complete | Worker modules and bootstrap runtime | Async processing and bootstrap sequence notes |
| 5 | complete | Shared packages | Cross-package dependency and reusable domain types |
| 6 | complete | Web app routes, components, API client | UI-to-API interaction map |
| 7 | complete | Consolidation | UML candidate diagrams and priority list |

## Reading Rules

- Read implementation source, not only filenames or generated artifacts.
- Prefer module entry points first, then controllers/services, then supporting utilities.
- Record facts with file references and mark inference separately.
- Keep existing repository planning files intact; this task uses `uml_source_reading_plan.md`, `uml_source_findings.md`, and `uml_source_progress.md`.

## Errors

| Time | Error | Resolution |
| --- | --- | --- |
| 2026-05-18 | `rg` is not installed in the environment | Use `find`, `grep`, `sed`, `awk` instead |
