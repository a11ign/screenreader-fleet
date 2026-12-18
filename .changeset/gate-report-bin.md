---
"@a11ign/screenreader-fleet": minor
---

New `a11ign-gate-report` bin (A11-711): reads a job fetched with `fleet job fetch` and reports whether its captures found the structure their pages have (`allSweepsSkipped`, `emptyWithStructure`, `withStructure`, `failed`, `dialogAtStart`, walk endings), optionally beside a baseline job, and exits 1 on a correctness failure. The Owner's `gate-report.py`, kept in the package so gates and smokes run the same code.
