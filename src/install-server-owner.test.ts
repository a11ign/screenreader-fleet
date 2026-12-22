/**
 * The install server's unit is control's (A11-827). A unit kept here was installed on the control plane by hand and no play shipped it, so it
 * went stale there: a box installed from it would stop with "no pinned Node version".
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "@rstest/core";

const BARE_METAL = fileURLToPath(new URL("./provisioning/bare-metal/", import.meta.url));
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("this repository ships no systemd unit for the install server", () => {
  assert.deepEqual(readdirSync(BARE_METAL).filter((name) => name.endsWith(".service")), []);
});

test("the instructions for the install server name control's play, not a unit to copy or a path in the old core checkout", () => {
  for (const path of ["./provisioning/bare-metal/README.md", "./provisioning/bare-metal/serve-bootstrap.sh", "./provisioning/bootstrap-control-plane.sh"]) {
    assert.match(read(path), /ansible\/install-server\.yml/, path);
    assert.doesNotMatch(read(path), /packages\/worker-fleet\/\S*serve-bootstrap|see the unit's header|`a11y-bootstrap\.service` beside/, path);
  }
  assert.doesNotMatch(read("./provisioning/bare-metal/README.md"), /it is not a service/);
});
