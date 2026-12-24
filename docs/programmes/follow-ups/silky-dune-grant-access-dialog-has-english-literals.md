+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Grant access dialog has English literals

## Question

The "Grant access" dialog that opens from `/admin/applications/:id` has its own
English literals and is not covered by clever-bay (PR #289), which moved the
Overview's strings to the catalog. Move the dialog's strings to the catalog, so the
French page shows no English there.

## Look at

- `app/components/QuickGrantDialog/QuickGrantDialog.tsx`: the English literals.
- `app/locales/en/translation.json` and the French catalog beside it: the keys.
- `app/test/tab-param.test.tsx`: mentions the "Grant access" text; check it still passes.

## Answer looks like

Every visible string of the dialog comes from the catalog, in both locales, and
the French dialog shows no English. Existing tests pass.
