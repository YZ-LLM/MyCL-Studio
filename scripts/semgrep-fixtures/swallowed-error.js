// Fixture for the Faz 10 rule mycl-swallowed-error-js (assets/quality-rules/code-quality.yml), prompt 55.
// scripts/check.sh step 6 runs semgrep on this file: a line holding the marker comment (see MARK below) says the NEXT
// line must be reported; no other line may be reported. Policy: a try/catch swallow whose reason is written as a
// comment INSIDE the catch block is allowed; an empty one is not; empty or commented `.catch(...)` handlers are not.
// MARK = EXPECT_FINDING_NEXT_LINE
/* eslint-disable */
async function f() {
  return 1;
}

// ── must be reported ────────────────────────────────────────────────────────

// 1. bare empty catch
// EXPECT_FINDING_NEXT_LINE
try { f(); } catch {}

// 2. empty catch with a parameter
// EXPECT_FINDING_NEXT_LINE
try { f(); } catch (e) {}

// 3. empty statement only
// EXPECT_FINDING_NEXT_LINE
try { f(); } catch (e) { ; }

// 4. multi-line, completely empty block
try {
  f();
// EXPECT_FINDING_NEXT_LINE
} catch {
}

// 5. comment AFTER the empty block does not count
// EXPECT_FINDING_NEXT_LINE
try { f(); } catch {} // swallowed on purpose

// 6. comment BEFORE the empty block does not count
// EXPECT_FINDING_NEXT_LINE
try { f(); } /* reason before */ catch {}

// 7. empty promise handler
// EXPECT_FINDING_NEXT_LINE
f().catch(() => {});

// 8. empty promise handler with a parameter
// EXPECT_FINDING_NEXT_LINE
f().catch((e) => {});

// 9. commented promise handler still needs the directive on its line
// EXPECT_FINDING_NEXT_LINE
f().catch(() => { /* best-effort */ });

// 10. empty function-style promise handler
// EXPECT_FINDING_NEXT_LINE
f().catch(function () {});

// 11. commented function-style promise handler still needs the directive
// EXPECT_FINDING_NEXT_LINE
f().catch(function (e) { /* best-effort */ });

// ── must NOT be reported ────────────────────────────────────────────────────

// 12. one-line block comment inside the catch (the template example)
try { f(); } catch { /* best-effort: logging must never throw, retry, or recurse */ }

// 13. multi-line catch with a line comment inside
try {
  f();
} catch {
  // best-effort: cleanup failure must not mask the original result
}

// 14. parameter + comment inside
try { f(); } catch (e) { /* best-effort: optional cache */ }

// 15. two comment lines inside
try {
  f();
} catch {
  // best-effort: telemetry is optional
  // a failure here must not break the request
}

// 16. directive written inside the block (counts as a reason comment)
try {
  f();
} catch {
  // nosemgrep: mycl-swallowed-error-js - best-effort: log endpoint may be down
}

// 17. error handled
try { f(); } catch (e) { console.error(e); }

// 18. directive on the catch line
try { f(); } catch {} // nosemgrep: mycl-swallowed-error-js - best-effort: optional warm-up

// 19. directive on the promise handler line
f().catch(() => {}); // nosemgrep: mycl-swallowed-error-js - best-effort: fire and forget

// ── block comments must not run past their own close (prompt 55 addendum) ────
// A non-empty catch that starts with a comment, then a truly empty catch, then a reason-commented catch: with a lazy
// `[\s\S]*?` block-comment part the exclusion stretched from the first block to a later `*/ }` and hid the empty one.

// 20. comment first, but the block is not empty (handled)
try { f(); } catch (e) { /* note */ console.error(e); }

// 21. truly empty catch between them
// EXPECT_FINDING_NEXT_LINE
try { f(); } catch {}

// 22. reason comment inside
try { f(); } catch { /* best-effort: optional prefetch */ }

// 23. block comment containing stars
try { f(); } catch { /* best-effort: a * b ** c */ }

// 24. multi-line doc-style block comment inside
try {
  f();
} catch {
  /**
   * best-effort: the warm-up request is optional
   */
}

// 25. last line stays a bare empty catch so any future over-reaching exclusion shows up
// EXPECT_FINDING_NEXT_LINE
try { f(); } catch {}
