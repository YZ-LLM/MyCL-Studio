# Fixture for the Faz 10 rule mycl-swallowed-error-python (assets/quality-rules/code-quality.yml), prompt 91 (run 73).
# scripts/check.sh step 6 runs semgrep on this file: a line holding the marker comment (see MARK below) says the NEXT line
# (the `try:` line, where semgrep starts the finding) must be reported; no other line may be reported. Policy: an except
# whose body is a single `pass` or `...` swallows the error; re-raising, returning, logging (even followed by pass) do not.
# MARK = EXPECT_FINDING_NEXT_LINE
import logging

log = logging.getLogger(__name__)


class HttpError(Exception):
    pass


def f():
    return 1


def handlers():
    # ── must be reported ────────────────────────────────────────────────────

    # 1. bare except, pass
    # EXPECT_FINDING_NEXT_LINE
    try:
        f()
    except:
        pass

    # 2. bare except, Ellipsis
    # EXPECT_FINDING_NEXT_LINE
    try:
        f()
    except:
        ...

    # 3. typed except, pass
    # EXPECT_FINDING_NEXT_LINE
    try:
        f()
    except ValueError:
        pass

    # 4. typed except, Ellipsis
    # EXPECT_FINDING_NEXT_LINE
    try:
        f()
    except ValueError:
        ...

    # 5. bound except, pass
    # EXPECT_FINDING_NEXT_LINE
    try:
        f()
    except ValueError as e:
        pass

    # 6. pass followed by else
    # EXPECT_FINDING_NEXT_LINE
    try:
        f()
    except ValueError:
        pass
    else:
        f()

    # 7. pass followed by finally
    # EXPECT_FINDING_NEXT_LINE
    try:
        f()
    except ValueError:
        pass
    finally:
        f()

    # 8. pass followed by else and finally
    # EXPECT_FINDING_NEXT_LINE
    try:
        f()
    except ValueError:
        pass
    else:
        f()
    finally:
        f()

    # 9. several handlers, one of them swallows
    # EXPECT_FINDING_NEXT_LINE
    try:
        f()
    except KeyError:
        raise
    except ValueError:
        pass

    # ── must NOT be reported ────────────────────────────────────────────────

    # 10. re-raise as an HTTP error (run 73's false alarm)
    try:
        f()
    except ValueError:
        raise HttpError(400, "bad input")

    # 11. raise from
    try:
        f()
    except ValueError as e:
        raise RuntimeError("wrapped") from e

    # 12. log and return
    try:
        f()
    except ValueError:
        log.warning("bad value")
        return None

    # 13. return a value
    try:
        f()
    except ValueError:
        return 0

    # 14. log, then pass (the error is not silent)
    try:
        f()
    except ValueError:
        log.warning("ignored bad value")
        pass
