/**
 * The control plane keeps no GitHub credential (A11-831): control's fleet-hold check reads the public rows without one.
 * A bootstrap that still asked for a token file would have a rebuilt control plane mint one again, to expire unnoticed.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "@rstest/core";

const BOOTSTRAP = readFileSync(new URL("./provisioning/bootstrap-control-plane.sh", import.meta.url), "utf8");

test("the control-plane bootstrap asks for no GitHub token", () => {
  assert.doesNotMatch(BOOTSTRAP, /gh-token|GH_TOKEN/);
});

test("the control-plane bootstrap still installs gh", () => {
  assert.match(BOOTSTRAP, /apt-get install -y -qq gh >/);
});
