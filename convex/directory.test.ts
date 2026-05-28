/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, describe } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { pathAncestors } from "./directory";

const modules = import.meta.glob("./**/*.ts");

describe("pathAncestors", () => {
  test("returns path and all parents", () => {
    expect(pathAncestors("/home/user/files")).toEqual([
      "/home/user/files",
      "/home/user",
      "/home",
    ]);
  });
});

describe("directory", () => {
  test("create is idempotent for the same path", async () => {
    const t = convexTest(schema, modules);
    const sandboxId = await t.mutation(api.sandbox.create, {
      name: "dir-test",
    });

    await t.mutation(api.directory.create, {
      sandboxId,
      path: "/home/user/data",
    });
    await t.mutation(api.directory.create, {
      sandboxId,
      path: "/home/user/data",
    });

    const dirs = await t.query(api.directory.listBySandbox, { sandboxId });
    expect(dirs).toHaveLength(1);
  });
});
