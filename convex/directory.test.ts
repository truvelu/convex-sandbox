/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, describe } from "vitest";
import { api } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function setupSandboxAndStorage(t: ReturnType<typeof convexTest>) {
  const sandboxId = await t.mutation(api.sandbox.create, {
    name: "test-sandbox",
  });
  const storageId: Id<"_storage"> = await t.run(async (ctx) => {
    const blob = new Blob(["hello world"], { type: "text/plain" });
    return await ctx.storage.store(blob);
  });
  return { sandboxId, storageId };
}

describe("directory", () => {
  test("createFile stores name and extension from path", async () => {
    const t = convexTest(schema, modules);
    const { sandboxId, storageId } = await setupSandboxAndStorage(t);

    const nodeId = await t.mutation(api.directory.createFile, {
      sandboxId,
      path: "/home/user/test.txt",
      storageId,
    });

    const node = await t.query(api.directory.get, { id: nodeId });
    expect(node).toMatchObject({
      sandboxId,
      name: "test",
      extension: "txt",
      storageId,
      parentId: expect.any(String),
    });
  });

  test("createFile creates parent directory chain", async () => {
    const t = convexTest(schema, modules);
    const { sandboxId, storageId } = await setupSandboxAndStorage(t);

    await t.mutation(api.directory.createFile, {
      sandboxId,
      path: "/home/user/nested.txt",
      storageId,
    });

    const nodes = await t.query(api.directory.listBySandbox, { sandboxId });
    const dirs = nodes.filter((n) => n.isDirectory).map((n) => n.path).sort();
    expect(dirs).toEqual(["/home", "/home/user"]);
  });

  test("listBySandbox returns computed paths", async () => {
    const t = convexTest(schema, modules);
    const { sandboxId, storageId } = await setupSandboxAndStorage(t);

    await t.mutation(api.directory.createFile, {
      sandboxId,
      path: "/home/user/a.txt",
      storageId,
    });

    const nodes = await t.query(api.directory.listBySandbox, { sandboxId });
    const file = nodes.find((n) => n.name === "a" && n.extension === "txt");
    expect(file?.path).toBe("/home/user/a.txt");
    expect(file?.isDirectory).toBe(false);
  });

  test("ensurePaths creates empty directories", async () => {
    const t = convexTest(schema, modules);
    const sandboxId = await t.mutation(api.sandbox.create, { name: "dirs" });

    await t.mutation(api.directory.ensurePaths, {
      sandboxId,
      paths: ["/home/user/workspace"],
    });

    const nodes = await t.query(api.directory.listBySandbox, { sandboxId });
    const dirs = nodes.filter((n) => n.isDirectory).map((n) => n.path).sort();
    expect(dirs).toEqual(["/home", "/home/user", "/home/user/workspace"]);
  });

  test("remove deletes a file node", async () => {
    const t = convexTest(schema, modules);
    const { sandboxId, storageId } = await setupSandboxAndStorage(t);

    const nodeId = await t.mutation(api.directory.createFile, {
      sandboxId,
      path: "/home/user/gone.txt",
      storageId,
    });

    await t.mutation(api.directory.remove, { id: nodeId });
    const node = await t.query(api.directory.get, { id: nodeId });
    expect(node).toBeNull();
  });
});
