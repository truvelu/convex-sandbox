import { ConvexError, v } from "convex/values";
import { mutation, query, MutationCtx, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { buildPath, parseSegment, pathToSegments } from "./fsPath";

type DirectoryDoc = Doc<"directories">;

function isDirectory(node: DirectoryDoc): boolean {
  return node.storageId === null;
}

function loadNodes(
  ctx: MutationCtx | QueryCtx,
  sandboxId: Id<"sandboxes">
): Promise<DirectoryDoc[]> {
  return ctx.db
    .query("directories")
    .withIndex("bySandboxId", (q) => q.eq("sandboxId", sandboxId))
    .collect();
}

function buildIndex(nodes: DirectoryDoc[]) {
  const byId = new Map(nodes.map((n) => [n._id, n]));
  const byPath = new Map<string, DirectoryDoc>();
  for (const node of nodes) {
    byPath.set(buildPath(node, byId), node);
  }
  return { byId, byPath };
}

async function findChild(
  ctx: MutationCtx | QueryCtx,
  sandboxId: Id<"sandboxes">,
  parentId: Id<"directories"> | null,
  name: string,
  extension: string | null
): Promise<DirectoryDoc | null> {
  const siblings = parentId
    ? await ctx.db
        .query("directories")
        .withIndex("byParentId", (q) => q.eq("parentId", parentId))
        .collect()
    : await ctx.db
        .query("directories")
        .withIndex("bySandboxId", (q) => q.eq("sandboxId", sandboxId))
        .collect();

  return (
    siblings.find(
      (n) =>
        n.parentId === parentId &&
        n.name === name &&
        n.extension === extension
    ) ?? null
  );
}

async function insertDirectory(
  ctx: MutationCtx,
  sandboxId: Id<"sandboxes">,
  parentId: Id<"directories"> | null,
  name: string
): Promise<Id<"directories">> {
  const existing = await findChild(ctx, sandboxId, parentId, name, null);
  if (existing) {
    if (!isDirectory(existing)) {
      throw new ConvexError(`Path component is not a directory: ${name}`);
    }
    return existing._id;
  }
  return await ctx.db.insert("directories", {
    sandboxId,
    name,
    extension: null,
    parentId,
    storageId: null,
  });
}

async function ensureDirectoryAtPath(
  ctx: MutationCtx,
  sandboxId: Id<"sandboxes">,
  path: string
): Promise<Id<"directories"> | null> {
  const segments = pathToSegments(path);
  if (segments.length === 0) return null;

  let parentId: Id<"directories"> | null = null;
  for (const segment of segments) {
    const { name, extension } = parseSegment(segment);
    if (extension !== null) {
      throw new ConvexError(`Not a directory path: ${path}`);
    }
    parentId = await insertDirectory(ctx, sandboxId, parentId, name);
  }
  return parentId;
}

async function deleteNodeRecursive(
  ctx: MutationCtx,
  nodeId: Id<"directories">
): Promise<void> {
  const children = await ctx.db
    .query("directories")
    .withIndex("byParentId", (q) => q.eq("parentId", nodeId))
    .collect();
  for (const child of children) {
    await deleteNodeRecursive(ctx, child._id);
  }
  const node = await ctx.db.get(nodeId);
  if (!node) return;
  if (node.storageId) {
    await ctx.storage.delete(node.storageId);
  }
  await ctx.db.delete(nodeId);
}

export const listBySandbox = query({
  args: { sandboxId: v.id("sandboxes") },
  handler: async (ctx, args) => {
    const nodes = await loadNodes(ctx, args.sandboxId);
    const { byId } = buildIndex(nodes);
    return nodes.map((node) => ({
      ...node,
      path: buildPath(node, byId),
      isDirectory: isDirectory(node),
    }));
  },
});

export const get = query({
  args: { id: v.id("directories") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.id);
  },
});

export const getContentUrl = query({
  args: { id: v.id("directories") },
  handler: async (ctx, args) => {
    const node = await ctx.db.get(args.id);
    if (!node?.storageId) return null;
    return await ctx.storage.getUrl(node.storageId);
  },
});

export const ensurePaths = mutation({
  args: {
    sandboxId: v.id("sandboxes"),
    paths: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const unique = [...new Set(args.paths)].sort(
      (a, b) => a.length - b.length
    );
    for (const path of unique) {
      await ensureDirectoryAtPath(ctx, args.sandboxId, path);
    }
  },
});

async function upsertFileByPathImpl(
  ctx: MutationCtx,
  args: {
    sandboxId: Id<"sandboxes">;
    path: string;
    storageId: Id<"_storage">;
  }
): Promise<Id<"directories">> {
  const segments = pathToSegments(args.path);
  if (segments.length === 0) {
    throw new ConvexError("Invalid file path");
  }

  const fileSegment = segments[segments.length - 1]!;
  const { name, extension } = parseSegment(fileSegment);
  const dirPath =
    segments.length > 1 ? "/" + segments.slice(0, -1).join("/") : null;

  const parentId = dirPath
    ? await ensureDirectoryAtPath(ctx, args.sandboxId, dirPath)
    : null;

  const existing = await findChild(
    ctx,
    args.sandboxId,
    parentId,
    name,
    extension
  );

  if (existing) {
    if (isDirectory(existing)) {
      throw new ConvexError(`Path is a directory: ${args.path}`);
    }
    if (existing.storageId) {
      await ctx.storage.delete(existing.storageId);
    }
    await ctx.db.patch(existing._id, { storageId: args.storageId });
    return existing._id;
  }

  return await ctx.db.insert("directories", {
    sandboxId: args.sandboxId,
    name,
    extension,
    parentId,
    storageId: args.storageId,
  });
}

export const upsertFileByPath = mutation({
  args: {
    sandboxId: v.id("sandboxes"),
    path: v.string(),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args) => {
    return await upsertFileByPathImpl(ctx, args);
  },
});

export const removeByPath = mutation({
  args: {
    sandboxId: v.id("sandboxes"),
    path: v.string(),
    recursive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const nodes = await loadNodes(ctx, args.sandboxId);
    const { byPath } = buildIndex(nodes);
    const node = byPath.get(args.path);
    if (!node) return;

    if (isDirectory(node)) {
      const children = nodes.filter((n) => n.parentId === node._id);
      if (children.length > 0 && !args.recursive) {
        throw new ConvexError(`Directory not empty: ${args.path}`);
      }
    }

    await deleteNodeRecursive(ctx, node._id);
  },
});

export const moveByPath = mutation({
  args: {
    sandboxId: v.id("sandboxes"),
    srcPath: v.string(),
    destPath: v.string(),
  },
  handler: async (ctx, args) => {
    const nodes = await loadNodes(ctx, args.sandboxId);
    const { byPath } = buildIndex(nodes);
    const srcNode = byPath.get(args.srcPath);
    if (!srcNode) {
      throw new ConvexError(`Source not found: ${args.srcPath}`);
    }

    const destSegments = pathToSegments(args.destPath);
    if (destSegments.length === 0) {
      throw new ConvexError("Invalid destination path");
    }

    const destSegment = destSegments[destSegments.length - 1]!;
    const { name, extension } = parseSegment(destSegment);
    const destDirPath =
      destSegments.length > 1
        ? "/" + destSegments.slice(0, -1).join("/")
        : null;

    const destParentId = destDirPath
      ? await ensureDirectoryAtPath(ctx, args.sandboxId, destDirPath)
      : null;

    const conflict = await findChild(
      ctx,
      args.sandboxId,
      destParentId,
      name,
      extension
    );
    if (conflict && conflict._id !== srcNode._id) {
      throw new ConvexError(`Destination already exists: ${args.destPath}`);
    }

    await ctx.db.patch(srcNode._id, {
      parentId: destParentId,
      name,
      extension,
    });
  },
});

/** Create a file node for tests and seeding. */
export const createFile = mutation({
  args: {
    sandboxId: v.id("sandboxes"),
    path: v.string(),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args) => {
    return await upsertFileByPathImpl(ctx, args);
  },
});

export const remove = mutation({
  args: { id: v.id("directories") },
  handler: async (ctx, args) => {
    await deleteNodeRecursive(ctx, args.id);
  },
});
