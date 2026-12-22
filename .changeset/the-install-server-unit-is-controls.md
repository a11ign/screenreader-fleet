---
"@a11ign/screenreader-fleet": patch
---

`src/provisioning/bare-metal/a11y-bootstrap.service` is removed. `a11ign/control` owns the install server's unit and lays it with `ansible/install-server.yml` (A11-827); the copy here named a path in the old core checkout, and the unit hand-installed from an earlier version of it served no pins manifest. The README and the headers that pointed at it now name the play.
