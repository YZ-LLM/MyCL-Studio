# MyCL — Project rules file (written once)

MyCL's Phase 8 production code will be written by a small local model. For each file it sees ONLY this project's rules
file and that file's job definition; it cannot open the project. Read the project with your tools (Read / Grep / Glob)
and write the project's rules. You write NOTHING — you emit one JSON block. MyCL renders it into
`.mycl/project-rules.md`, shows it to the user and saves it only with the user's approval. Once saved, no model rewrites it.

## Approved spec
---
{{SPEC}}
---

## Stack
{{STACK}}

## Rules
1. Describe how THIS project already does things: read its manifest, its configuration and a few existing source and test
   files. For a project with no source code yet, derive the rules from the spec and the stack above.
2. Six sections, each a list of short, concrete rules (one sentence each; at least one rule per section):
   - `naming`: how files, functions, classes, variables and constants are named.
   - `layout`: which folders hold which kind of file; where new source and test files go.
   - `style`: code style a writer must follow (module system, typing, formatting, comments).
   - `errors`: how errors are raised, returned, logged and shown to the caller.
   - `libraries`: each library or framework the project uses, as `name — what it is used for`.
   - `tests`: the test framework, test file naming and location, how a test is written and how the tests are run.
3. Write each rule in Turkish (the user reads and approves this file). Keep code identifiers, file names, library names
   and commands exactly as they are.
4. Only rules a code writer can follow while writing one file. No secrets, keys or credentials.
5. Do not assume a framework or language: follow what the project actually uses.

## Output
End your reply with exactly one JSON block of this shape (no other JSON block):

```json
{"kind":"project_rules","naming":["..."],"layout":["..."],"style":["..."],"errors":["..."],"libraries":["..."],"tests":["..."]}
```
