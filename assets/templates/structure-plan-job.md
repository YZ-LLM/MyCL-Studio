
## Job definition for the local code writer (required for every file that is NOT a test file or a dependency manifest)
MyCL's local code writer (a small local model) writes each non-test file of this plan on its own. For one file it sees
ONLY the project rules below and that file's job definition; it cannot open other files. So every non-test file also
carries these fields:
- `signatures`: the full signature of every function, method or class this file will contain or change, written exactly
  as it will appear in the code (name, parameters, types where the language has them, return type). One string each.
- `uses`: one entry `{"path":"...","signatures":["..."]}` for every OTHER project file this file imports or calls, with
  the exact signatures it uses from that file. For a file that exists in the project, copy each signature exactly as it
  appears in that file (MyCL checks the text is there). For a file of this plan, use the exact strings of that file's own
  `signatures`. An empty list when the file uses no other project file.
- `rules`: the project rules below that this file must follow, as short sentences.
Test files do not carry these fields, and neither do dependency manifests (package.json, requirements.txt, pyproject.toml,
go.mod, Cargo.toml and the like): the coding agent writes them with the tests. MyCL derives each file's tests from the plan's test files that share its
acceptance criteria. Shape of a non-test entry (the content is only an example):
{"path":"src/example.ext","action":"create","acs":["AC1"],"purpose":"one sentence","adds":["exampleName"],"signatures":["exampleName(input: string): number"],"uses":[{"path":"src/other.ext","signatures":["helper(x: number): number"]}],"rules":["Function names use camelCase."]}

### Project rules (`.mycl/project-rules.md`)
---
{{PROJECT_RULES}}
---
