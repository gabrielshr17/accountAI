import fs from "node:fs";
import path from "node:path";
import { getDataDir } from "./db";
import type { StorageStatus } from "./types";

type DeviceOf = (target: string) => number | bigint;

const statDevice: DeviceOf = (target) => fs.statSync(target).dev;

export function isSeparateMount(dir: string, deviceOf: DeviceOf = statDevice): boolean {
  const resolved = path.resolve(dir);
  const parent = path.dirname(resolved);
  if (parent === resolved) return true;
  try {
    return deviceOf(resolved) !== deviceOf(parent);
  } catch (error) {
    console.error("storage check failed", resolved, error);
    return false;
  }
}

export function getStorageStatus(): StorageStatus {
  return {
    required: process.env.ACCOUNTAI_REQUIRE_PERSISTENT_DISK === "true",
    persistent: isSeparateMount(getDataDir()),
  };
}

export function warnIfStorageIsTemporary(): void {
  const status = getStorageStatus();
  if (status.required && !status.persistent) {
    console.error(
      `ACCOUNTAI_REQUIRE_PERSISTENT_DISK is true but ${getDataDir()} is not a mounted disk: users, clients and files will be erased on every restart. Attach a persistent disk at this path.`,
    );
  }
}
