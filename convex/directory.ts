import { v } from "convex/values";
import { mutation, query, MutationCtx, QueryCtx } from "./_generated/server";
import { Id } from "./_generated/dataModel";

/** All directory paths from a path up to (but not including) root. */
export function pathAncestors(path: string): string[] {
  const paths: string[] = [];
  let p = path.replace(/\/+$/, "");
  if (!p) return paths;
  while (p !== "/") {
    paths.push(p);
    const idx = p.lastIndexOf("/");
    if (idx <= 0) break;
    p = p.slice(0, idx) || "/";
  }
  return paths;
}

const pathExists = async (
  ctx: MutationCtx | QueryCtx,
  sandboxId: Id<"sandboxes">,
  path: string
) => {
  const existing = await ctx.db
    .query("directories")
    .withIndex("bySandboxIdAndPath", (q) =>
      q.eq("sandboxId", sandboxId).eq("path", path)
    )
    .first();
  return existing !== null;
};

export const create = mutation({
  args: {
    sandboxId: v.id("sandboxes"),
    path: v.string(),
  },
  handler: async (ctx, args) => {
    if (await pathExists(ctx, args.sandboxId, args.path)) {
      return null;
    }
    return await ctx.db.insert("directories", {
      sandboxId: args.sandboxId,
      path: args.path,
    });
  },
});

export const listBySandbox = query({
  args: { sandboxId: v.id("sandboxes") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("directories")
      .withIndex("bySandboxId", (q) => q.eq("sandboxId", args.sandboxId))
      .collect();
  },
});

export const remove = mutation({
  args: { id: v.id("directories") },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.id);
  },
});

export const removeByPath = mutation({
  args: {
    sandboxId: v.id("sandboxes"),
    path: v.string(),
    recursive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const dirs = await ctx.db
      .query("directories")
      .withIndex("bySandboxId", (q) => q.eq("sandboxId", args.sandboxId))
      .collect();

    const prefix = args.path.endsWith("/") ? args.path : `${args.path}/`;
    for (const dir of dirs) {
      const matches =
        dir.path === args.path ||
        (args.recursive && dir.path.startsWith(prefix));
      if (matches) {
        await ctx.db.delete(dir._id);
      }
    }
  },
});
