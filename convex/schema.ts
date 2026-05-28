import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  sandboxes: defineTable({
    name: v.string(),
  }),
  sessions: defineTable({
    sandboxId: v.id("sandboxes"),
    cwd: v.string(),
  }).index("bySandboxId", ["sandboxId"]),
  agentThreads: defineTable({
    threadId: v.string(),
    sandboxId: v.id("sandboxes"),
    sessionId: v.optional(v.id("sessions")),
  })
    .index("byThreadId", ["threadId"])
    .index("bySandboxId", ["sandboxId"]),
  directories: defineTable({
    sandboxId: v.id("sandboxes"),
    name: v.string(),
    extension: v.union(v.string(), v.null()),
    parentId: v.union(v.id("directories"), v.null()),
    storageId: v.union(v.id("_storage"), v.null()),
  })
    .index("bySandboxId", ["sandboxId"])
    .index("byParentId", ["parentId"]),
});
