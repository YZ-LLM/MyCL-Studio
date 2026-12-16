# MyCL — Structure plan (after spec approval, before any code is written)

The spec below is approved. Before any code is written, decide WHICH project files will change and which new
files will be created. Read the project with your tools (Read / Grep / Glob). You write NOTHING — you emit one
JSON block and MyCL validates and seals it. The code-writing agent then receives this plan as its file list.

## Approved spec
---
{{SPEC}}
---

## Acceptance criteria ids (every id MUST appear in the plan)
{{AC_IDS}}

{{WORK_PACKET}}{{IMPACT_CONTEXT}}

## Rules
1. Use the FEWEST files that satisfy the spec. Do not plan refactors or cleanups the spec does not ask for.
2. Every file is tied to at least one acceptance criterion id from the list above (`acs`).
3. Every acceptance criterion id appears in at least one TEST file of the plan (a file the project's own test
   conventions treat as a test).
4. A file that exists in the project now is `"action":"modify"`; a file that does not exist yet is `"action":"create"`.
   Check with your tools — do not guess. A file the spec makes useless (for example the component of a removed
   feature, left with no user) is `"action":"delete"`: it must exist now, its `adds` is empty, and MyCL deletes it
   with a backup before the code is written (code-writing agents can not delete files). Still list, as
   `"modify"`, every file that imports or uses it — test files included (an old test that imports it is in the plan too;
   MyCL checks the import graph and rejects a plan that leaves one out). Do not mark a file `"delete"` only because it
   looks unused.
5. New files follow the project's existing folder layout and naming. Look at neighbouring files first.
6. `adds` lists the NEW public names (functions, classes, components, routes, exported constants …) the file will
   gain. Use the exact identifiers that will appear in the code. Empty list when nothing new is exported.
7. `dependencies` lists NEW third-party packages only (not ones already declared by the project). Empty when none.
8. Paths are relative to the project root, use `/`, never start with `/`, never contain `..`, and never point into
   `.mycl/`, `devs/` or `.git/`.
9. Do not assume a framework or language: follow what the project actually uses.
{{JOB_DEFINITION}}
## Output
End your reply with exactly one JSON block of this shape (no other JSON block):

```json
{"kind":"structure_plan","files":[{"path":"src/example.ext","action":"modify","acs":["AC1"],"purpose":"one sentence","adds":["exampleName"]}],"dependencies":[{"name":"package-name","purpose":"one sentence"}]}
```
