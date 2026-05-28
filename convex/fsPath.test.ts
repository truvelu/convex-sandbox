/// <reference types="vite/client" />
import { expect, test, describe } from "vitest";
import {
  buildPath,
  parseSegment,
  pathAncestors,
  pathToSegments,
} from "./fsPath";

describe("fsPath", () => {
  test("parseSegment splits extension from filename", () => {
    expect(parseSegment("foo.md")).toEqual({ name: "foo", extension: "md" });
    expect(parseSegment("README")).toEqual({
      name: "README",
      extension: null,
    });
    expect(parseSegment(".gitignore")).toEqual({
      name: ".gitignore",
      extension: null,
    });
  });

  test("pathAncestors returns parent directory paths", () => {
    expect(pathAncestors("/home/user/files")).toEqual([
      "/home",
      "/home/user",
      "/home/user/files",
    ]);
  });

  test("buildPath reconstructs absolute path from parent chain", () => {
    const home = {
      _id: "1",
      name: "home",
      extension: null,
      parentId: null,
    };
    const user = {
      _id: "2",
      name: "user",
      extension: null,
      parentId: "1",
    };
    const file = {
      _id: "3",
      name: "readme",
      extension: "md",
      parentId: "2",
    };
    const byId = new Map<string, typeof home | typeof user | typeof file>([
      ["1", home],
      ["2", user],
      ["3", file],
    ]);
    expect(buildPath(file, byId)).toBe("/home/user/readme.md");
    expect(pathToSegments("/home/user/readme.md")).toEqual([
      "home",
      "user",
      "readme.md",
    ]);
  });
});
