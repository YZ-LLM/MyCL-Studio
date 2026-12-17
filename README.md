**English** (this page) · [Türkçe](README.tr.md)

<img width="976" height="1096" alt="610782287-2a471953-4ec7-48c7-9f87-1dc2b893c35b" src="https://github.com/user-attachments/assets/b09afda3-5f9b-47a7-ac73-4b88946e0af0" />

# MyCL Studio

**With MyCL Studio you do not need to review the written code by hand; the project passes quality checks clean.**

AI models can write code, but they skip steps, forget things, and say "done" without testing. MyCL puts the model inside a strict framework and backs these two claims like this:

- **It understands first, then writes.** It clarifies the request, writes a spec and gets your approval. It neither asks about nor adds anything you did not ask for.
- **The order never breaks.** The work goes through 17 phases in order. When a phase cannot measure something (the project has no tool for it, a setting turns it off, or it does not apply to the project), the chat says so and the verification summary shows it as not verified, or as not applicable when it does not apply. Duplicated code and performance are always measured with MyCL's own stack-independent checks as well, so these phases measure even when the project has no tool of its own.
- **It looks at measurements, not words.** Everything the model says it "did", MyCL measures itself: tests, security scan, the running app.
- **The writer does not review.** One model writes the code, another model looks for bugs; the tests themselves are tested too.
- **It does not give up.** If a measurement does not hold, it finds the cause, fixes it and measures again. A security finding cannot be waved through. Its limit: when a phase uses up its time budget, no new attempt starts; the job stops and says so.
- **It does not break what exists.** When a new request comes to a working project, the old behaviors are kept.

Measured durations (from test runs on an earlier build; a measurement, not a promise): about 20–30 minutes per request on an existing project, about 55 minutes for a new project.

It has three parts: a Tauri desktop shell ([src-tauri/](src-tauri/)), a React interface ([src/](src/)) and a Node orchestrator that runs the phases ([orchestrator/](orchestrator/)). It reaches the models through a Claude Code subscription (the `claude` command) or through the Anthropic API.

## Phases

| # | Phase | What it does |
|---|---|---|
| 0 | Debugging | Finds the root cause of the bug you report and proposes a fix. |
| 1 | Intent Collection | Clarifies what you want; it asks only about the ambiguity needed to do exactly what you asked, and it does not ask about or add features you did not ask for. |
| 2 | Precision Audit | Enriches the intent along eight dimensions and determines the project type. If the result contains several separate jobs, it splits them into work pieces when the parallel work setting is on. |
| 3 | Engineering Brief | Writes the brief and proposes the phases to run along with an estimated duration. It shows in advance which existing parts the request will break; if something you did not ask for will break or change, it asks you before any code is written (a change or removal the request itself asks for is not asked again). |
| 4 | Spec Writing | Writes the engineering spec with acceptance criteria. When the request removes or changes a feature, the help and guide texts, old tests and verification files describing it are in the same job's scope; no question is asked for them and nothing is "left with a known contradiction". A removed feature, or a value a later request changed (e.g. 10 days → 7 days), is no longer in later requests' list of existing behavior. |
| 5 | UI Build | Writes the interface, starts the application and opens it in the browser. |
| 6 | UI Review | Presents the interface for your review and waits for your decision; if the interface changes after approval, the review is requested once more. |
| 7 | Database Design | Designs the database schema. |
| 8 | BDD + TDD Implementation | Writes the tests first, then the code; when there is a structure plan, it works in a separate session per acceptance criterion, and MyCL itself checks each slice's tests and that the old tests are preserved. Files the plan says to delete are deleted by MyCL itself, with a backup, before the code is written (agents can not delete files). If the approved spec explicitly changes a value (e.g. 21 days instead of 14), old test lines changed only by that value pass without a question; when a question is needed, one question covers all affected old tests, and the same change in the same file is not asked twice in one job. Every new test file MyCL writes (the adversarial test included) passes the security scan and Phase 10's code quality rule in Phase 8 and is repaired there, before Phase 10 and 13. Earlier verification tests of a criterion the approved spec removes or changes are listed to the writer by name, so they are updated in this request rather than failing in Phase 16 (if one is still missed, it fails in Phase 16 and MyCL repairs it there; the old test change needs no question, and the repair is chosen without asking as described under gate failures below); when a removed feature's helper and its plain calls in kept tests go away, no old test question is asked. |
| 9 | Risk Review | Reviews the risks and immediately fixes what needs to be fixed. When the approved spec removes or changes a feature, deleting or updating MyCL's own verification tests of that feature counts as approved by the spec; deleting or weakening an unrelated old test is still refused. Old test updates that Phase 8 hands over are recorded here; if the regression review gives no readable verdict for them, Phase 9 does not pass, so the end-of-flow guard never rolls back an update the spec asked for. After Phase 9 MyCL refreshes the living documents (in-app help, user guide, feature list) from the project's current copies and lists the values the approved specs changed (e.g. 10 days → 7 days) so stale text is rewritten; Phases 10–17 then check what that step wrote, so a job that ends PASS also leaves green documents. |
| 10 | Lint | Runs the project's lint tool and MyCL's code quality checks. |
| 11 | Simplification | Measures duplicated code in the product code with MyCL's own stack-independent check (and, in a TypeScript project, unused exports with the language's tool). The measured value is written to the chat and the audit log. |
| 12 | Performance | Builds the project, then measures the bundle size, missing database indexes on foreign keys and the page performance score with MyCL's own stack-independent checks (and the project's own benchmark command if it has one). The page score is measured on the production build made in this phase, which MyCL serves itself (data requests go to the running app): a score below 90 (Lighthouse's "good" band) fails (unless the budget file is set to report only), and MyCL repairs it by making the product faster (the repair is chosen as described under gate failures below); the measurement is never loosened. If there is no such build to serve as a page, the development server is measured as before (regression and the old low floor of 25) and, if that does not fail, the page score is reported as not measured, never as passed. A missing index also fails at once (so does a bundle above a size ceiling, when the budget file sets one); for the score and the bundle size, a clear drop against the recorded baseline also fails. The measured values are written to the chat and the audit log. |
| 13 | Security | Runs the security scans; a security finding cannot be passed by accepting it; it must be fixed. |
| 14 | Unit Tests | Runs the unit tests. |
| 15 | Integration Tests | Runs the integration tests. |
| 16 | E2E Tests | Runs end-to-end tests in the browser. When it fails, the record names the failing tests and the error analysis gets their names and error messages (not the passing tests); a general quality check (e.g. accessibility) that fails on a real defect is fixed in the product, not loosened in the test. |
| 17 | Penetration Test | Runs a quick penetration scan on the running application (it kicks in once the project is 6 months old). If the scan is cut off from outside MyCL, it is retried, first with the same settings, then with a lighter load; it never counts as passed. |

The phases run in order: a phase starts only when the ones before it are closed. If a later phase whose turn has not come yet is requested (from the sidebar, a model decision or a fix), the flow continues from the first phase that is not closed and the reason is written to the chat; the request is kept and the phase runs when its turn comes. Going back to a closed phase is allowed. Phase 1 always starts through a single entry path; the end of the flow (verdict, summary) runs only when Phase 17 is closed ([details](docs/fazlar.md#nasıl-çalışır)).

If a gate fails, MyCL chooses the repair without asking you in a project it built itself (not one you opened with "Proje Aç" (Open Project)) (even when "Oto-cevap" (Auto-answer) is off): it tries every legitimate approach in order of likelihood, measures the gate again after each attempt, and does not retry, for that problem, an approach that did not work. A repair never undoes what you asked for: your approved spec outranks an older test, so a test that checks the old behavior is updated. These old test changes, which the approved spec explicitly covers, pass without a question: old test lines changed only by a value the spec changes (e.g. 21 days instead of 14), MyCL's own verification tests of a criterion the spec removes or changes, the checks of a module the plan deletes, and a security-only fix in a verification test MyCL wrote earlier when every expectation stays. Any other old test change is asked about (for example a test you wrote yourself for a feature the spec removes), in one question for all such tests, and the same change is not asked twice in one job. The app code is not changed back. If an old test still changed without your approval, MyCL puts it back before the verdict and reruns the tests; if they break, that is a regression and the app is repaired. The choice and its result are written to the audit log, not to the chat. Details: [Gates and verdict](docs/kapilar-ve-hukum.md).

When you choose "Revize" (Revise) on an approval question, the whole document opens: you quote the parts you want and write your opinion under them, the quotes accumulate, and "Gönder" (Send) sends them all to MyCL at once. If the document did not change at all after the revision, this is written to the chat ([details](docs/arayuz.md)).

The first approval question is the Phase 4 spec: no approval is asked at the end of Phases 1, 2 and 3, the summaries they produce are written to the chat for information and the flow continues; the phases that will run are also stated in one line without asking. If there is something you want to correct, you say it with "Revize" at the Phase 4 approval. A clarifying question is not an approval question and can come earlier: Phase 1 asks when the request is ambiguous, and Phase 3 asks before any code is written when the request would break or change something you did not ask for.

## Installation and first run

Requirements: macOS or Linux, Node 22 or later, Rust (`cargo`) and Tauri's system libraries.

```bash
bash setup.sh
```

[setup.sh](setup.sh) tries to install what is missing: Node packages, Rust, Tauri dependencies, security tools (`nuclei`, `katana`, `gitleaks`, `osv-scanner`, `semgrep`) and the Playwright browser. If you want to work with a subscription, install the Claude Code tool separately and sign in:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

```bash
claude auth login
```

Start the application:

```bash
npm run tauri dev
```

On first launch the "Ayarlar" (Settings) window opens and asks you to choose the main model on the "Modeller" (Models) tab. Entering an API key is optional; if you leave it empty, MyCL works with the subscription only. Then you pick a project folder and write what you want in the chat box. Today the interface text and MyCL's replies are in Turkish, and so are the detailed documents linked in this README. Building packages, the desktop shortcut and the other commands are in the [installation and development](docs/kurulum-ve-gelistirme.md) document.

## License and contributing

The repository has no license file; `package.json` and `src-tauri/Cargo.toml` carry no license field either.

Before contributing, read the [development](docs/kurulum-ve-gelistirme.md#geliştirme) section: `npm run check` is run after every change (build, tests, interface type check, leak and stale claim scan); the same check also runs automatically in CI on every push.
