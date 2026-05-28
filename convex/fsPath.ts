/** Split a filename segment into base name and extension (e.g. "foo.md" → foo, md). */
export function parseSegment(segment: string): {
  name: string;
  extension: string | null;
} {
  const lastDot = segment.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === segment.length - 1) {
    return { name: segment, extension: null };
  }
  return {
    name: segment.slice(0, lastDot),
    extension: segment.slice(lastDot + 1),
  };
}

/** Absolute path → segments (["home", "user", "foo.md"]). */
export function pathToSegments(path: string): string[] {
  return path.replace(/\/+$/, "").split("/").filter(Boolean);
}

/** All directory paths along a path, including the path itself if it is a directory. */
export function pathAncestors(path: string): string[] {
  const segments = pathToSegments(path);
  const paths: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    paths.push("/" + segments.slice(0, i + 1).join("/"));
  }
  return paths;
}

/** Parent path of a file or directory ("/home/user/foo.md" → "/home/user"). */
export function parentPath(path: string): string | null {
  const segments = pathToSegments(path);
  if (segments.length <= 1) {
    return segments.length === 1 ? "/" : null;
  }
  return "/" + segments.slice(0, -1).join("/");
}

export function formatSegment(name: string, extension: string | null): string {
  return extension ? `${name}.${extension}` : name;
}

export type FsNodeLike = {
  name: string;
  extension: string | null;
  parentId: string | null;
};

/** Build absolute path from a node and its ancestors. */
export function buildPath(
  node: FsNodeLike,
  nodesById: Map<string, FsNodeLike & { _id?: string }>
): string {
  const parts: string[] = [formatSegment(node.name, node.extension)];
  let currentParentId = node.parentId;
  while (currentParentId) {
    const parent = nodesById.get(currentParentId);
    if (!parent) break;
    parts.unshift(formatSegment(parent.name, parent.extension));
    currentParentId = parent.parentId;
  }
  return "/" + parts.join("/");
}
