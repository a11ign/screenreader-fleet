/** The fleet as two files on disk declare it. */
import { readFileSync } from "node:fs";

import type { WithNameUrl } from "../fleet-env.types.ts";
import { portFromGroupVars as portFromGroupVariables, workerNamesFromInventory, workersFromInventory } from "./hosts.ts";

/**
 * The same pairing, for files that must be there.
 *
 * @param inventoryPath the inventory
 * @param groupVariablesPath the group vars that declare the port
 * @returns each worker with its inventory name
 */
export function readNamedWorkers(inventoryPath: string, groupVariablesPath: string): WithNameUrl[] {
  const port = portFromGroupVariables(readFileSync(groupVariablesPath, "utf8"));
  const inventory = readFileSync(inventoryPath, "utf8");
  const names = workerNamesFromInventory(inventory, { port });
  return workersFromInventory(inventory, { port })
    .map((url) => ({ name: names[url] ?? url.replace(/^https?:\/\//, ""), url }));
}

/**
 * The fleet's URLs, for files that must be there.
 *
 * @param inventoryPath the inventory
 * @param groupVariablesPath the group vars that declare the port
 * @returns the worker URLs
 */
export function readWorkerUrls(inventoryPath: string, groupVariablesPath: string): string[] {
  const port = portFromGroupVariables(readFileSync(groupVariablesPath, "utf8"));
  return workersFromInventory(readFileSync(inventoryPath, "utf8"), { port });
}
