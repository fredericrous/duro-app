# Reviews: revoke dialog labels and focus after Done

Round 1 (sonnet-5-5), all approve-with-changes:

- backend (54k, 84 s): kind null at exit; test harness; browser expectations; t34 overlap; Safari click focus. All accepted.
- typescript (53k, 92 s): users case; kind ref; required ref prop; route stub action. All accepted.
- react (61k, 117 s): kind null at exit (high); harness (high); route test setup; span gap. All accepted.
- ui-design (41k, 60 s): kind ref; focus ring; Escape in Goal; Mockup line accepted. Labels flipping while closing rejected: predates, follow-up.

Round 2: react approve (34k, 28 s), ui-design approve (29k, 23 s), backend and typescript approve-with-changes (45k each).
Codex (high effort): approve-with-changes.

Carried into implementation:

- The "users" negative test asserts only after the dialog has left the DOM.
- Picture: Escape on wide screens is the exception.
- Required prop: remove it in useCertPanel and see typecheck fail.
- Codex: check what the focused span is called and where the next Tab goes (accessibility tree; no screen reader here).
