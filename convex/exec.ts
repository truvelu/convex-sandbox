"use node";

import { action } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { Bash } from "just-bash";
import type { InitialFiles, IFileSystem } from "just-bash";
import { api } from "./_generated/api";
import { Doc } from "./_generated/dataModel";
import { pathAncestors } from "./fsPath";

export const exec = action({
  args: {
    sessionId: v.id("sessions"),
    command: v.string(),
  },
  handler: async (ctx, args) => {
    const session: Doc<"sessions"> | null = await ctx.runQuery(
      api.session.get,
      {
        id: args.sessionId,
      }
    );
    if (!session) throw new ConvexError("Session not found");

    const sandbox: Doc<"sandboxes"> | null = await ctx.runQuery(
      api.sandbox.get,
      {
        id: session.sandboxId,
      }
    );
    if (!sandbox) throw new ConvexError("Sandbox not found");

    const nodes = await ctx.runQuery(api.directory.listBySandbox, {
      sandboxId: session.sandboxId,
    });

    const initialFiles: InitialFiles = {};
    for (const node of nodes) {
      if (node.isDirectory || !node.storageId) continue;
      const { storageId } = node;
      initialFiles[node.path] = async () => {
        const blob = await ctx.storage.get(storageId);
        if (!blob) return "";
        return await blob.text();
      };
    }

    const bash: Bash = new Bash({
      files: initialFiles,
      cwd: session.cwd,
      defenseInDepth: false,
    });

    const fs = bash.fs;

    const directoryPaths = nodes
      .filter((n) => n.isDirectory)
      .map((n) => n.path)
      .sort((a, b) => a.length - b.length);
    for (const dirPath of directoryPaths) {
      try {
        await fs.mkdir(dirPath, { recursive: true });
      } catch {
        // May already exist from a file's parent chain.
      }
    }

    const writtenPaths = new Set<string>();
    const deletedPaths = new Set<string>();
    const createdDirs = new Set<string>();
    const movedPaths: { src: string; dest: string }[] = [];

    const origWriteFile = fs.writeFile.bind(fs);
    fs.writeFile = async (...fsArgs: Parameters<IFileSystem["writeFile"]>) => {
      const path = fs.resolvePath(bash.getCwd(), fsArgs[0]);
      writtenPaths.add(path);
      deletedPaths.delete(path);
      return origWriteFile(...fsArgs);
    };

    const origAppendFile = fs.appendFile.bind(fs);
    fs.appendFile = async (
      ...fsArgs: Parameters<IFileSystem["appendFile"]>
    ) => {
      const path = fs.resolvePath(bash.getCwd(), fsArgs[0]);
      writtenPaths.add(path);
      deletedPaths.delete(path);
      return origAppendFile(...fsArgs);
    };

    const origRm = fs.rm.bind(fs);
    fs.rm = async (...fsArgs: Parameters<IFileSystem["rm"]>) => {
      const path = fs.resolvePath(bash.getCwd(), fsArgs[0]);
      deletedPaths.add(path);
      writtenPaths.delete(path);
      for (const dirPath of createdDirs) {
        const options = fsArgs[1];
        const recursive =
          typeof options === "object" && options !== null && options.recursive;
        if (
          dirPath === path ||
          (recursive && dirPath.startsWith(`${path}/`))
        ) {
          createdDirs.delete(dirPath);
        }
      }
      return origRm(...fsArgs);
    };

    const origMv = fs.mv.bind(fs);
    fs.mv = async (...fsArgs: Parameters<IFileSystem["mv"]>) => {
      const src = fs.resolvePath(bash.getCwd(), fsArgs[0]);
      const dest = fs.resolvePath(bash.getCwd(), fsArgs[1]);
      movedPaths.push({ src, dest });
      return origMv(...fsArgs);
    };

    const origCp = fs.cp.bind(fs);
    fs.cp = async (...fsArgs: Parameters<IFileSystem["cp"]>) => {
      const dest = fs.resolvePath(bash.getCwd(), fsArgs[1]);
      writtenPaths.add(dest);
      deletedPaths.delete(dest);
      return origCp(...fsArgs);
    };

    const origMkdir = fs.mkdir.bind(fs);
    fs.mkdir = async (...fsArgs: Parameters<IFileSystem["mkdir"]>) => {
      await origMkdir(...fsArgs);
      const resolved = fs.resolvePath(bash.getCwd(), fsArgs[0]);
      const options = fsArgs[1];
      const recursive =
        typeof options === "object" && options !== null && options.recursive;
      const pathsToTrack = recursive ? pathAncestors(resolved) : [resolved];
      for (const dirPath of pathsToTrack) {
        createdDirs.add(dirPath);
      }
      return;
    };

    const CWD_MARKER = "\x00__CWD__\x00";
    const result = await bash.exec(
      `${args.command}\n__exit_code=$?\necho "${CWD_MARKER}$(pwd)"\nexit $__exit_code`
    );

    let stdout = result.stdout;
    let newCwd = session.cwd;
    const markerIdx = stdout.lastIndexOf(CWD_MARKER);
    if (markerIdx !== -1) {
      const afterMarker = stdout.slice(markerIdx + CWD_MARKER.length);
      newCwd = afterMarker.split("\n")[0].trim();
      stdout = stdout.slice(0, markerIdx);
    }

    for (const { src, dest } of movedPaths) {
      try {
        await ctx.runMutation(api.directory.moveByPath, {
          sandboxId: session.sandboxId,
          srcPath: src,
          destPath: dest,
        });
      } catch {
        // Fall back to write/delete tracking if move fails (e.g. cross-device).
        deletedPaths.add(src);
        writtenPaths.add(dest);
      }
    }

    for (const path of writtenPaths) {
      if (movedPaths.some((m) => m.dest === path)) continue;
      try {
        const content = await bash.readFile(path);
        const blob = new Blob([content], { type: "text/plain" });
        const newStorageId = await ctx.storage.store(blob);
        await ctx.runMutation(api.directory.upsertFileByPath, {
          sandboxId: session.sandboxId,
          path,
          storageId: newStorageId,
        });
      } catch {
        // File may have been written then deleted in the same command.
      }
    }

    if (createdDirs.size > 0) {
      await ctx.runMutation(api.directory.ensurePaths, {
        sandboxId: session.sandboxId,
        paths: [...createdDirs],
      });
    }

    for (const path of deletedPaths) {
      if (movedPaths.some((m) => m.src === path)) continue;
      try {
        await ctx.runMutation(api.directory.removeByPath, {
          sandboxId: session.sandboxId,
          path,
          recursive: true,
        });
      } catch {
        // Path may not exist in the database.
      }
    }

    if (newCwd !== session.cwd) {
      await ctx.runMutation(api.session.update, {
        id: session._id,
        cwd: newCwd,
      });
    }

    return {
      stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
    };
  },
});
