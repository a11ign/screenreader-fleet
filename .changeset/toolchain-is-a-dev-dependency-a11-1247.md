---
"@a11ign/screenreader-fleet": patch
---

`@a11ign/toolchain` is a development dependency. Nothing the package ships imports it, and as a runtime dependency its required peer `@rstest/core` put the test runner, rspack and TypeScript into every production install, `control`'s among them (A11-1247).
