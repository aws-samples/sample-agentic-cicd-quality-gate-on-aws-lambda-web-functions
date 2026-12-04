import { describe, expect, it } from "vitest";
import { StageError } from "../../../src/lib/common/errors";
import type { ChangedFile } from "../../../src/lib/common/types";
import { parseChangedFiles } from "../../../src/lib/validation/diff";

const HUNK = "@@ -1 +1 @@\n-a\n+b\n";
const modified = (p: string) => `diff --git a/${p} b/${p}\nindex 1..2 100644\n--- a/${p}\n+++ b/${p}\n${HUNK}`;
const kinds = (files: ChangedFile[]) => files.map(({ path, changeType }) => ({ path, changeType }));

describe("parseChangedFiles", () => {
  it("reads the path, change type, and added line numbers per hunk", () => {
    const added = "diff --git a/new.js b/new.js\nnew file mode 100644\n--- /dev/null\n+++ b/new.js\n@@ -0,0 +1,2 @@\n+a\n+b\n";
    const twoHunks =
      "diff --git a/f.js b/f.js\n--- a/f.js\n+++ b/f.js\n" +
      "@@ -1,3 +1,4 @@\n keep\n-old\n+neu\n+extra\n tail\n" +
      "@@ -10,2 +11,3 @@\n j\n+k\n l\n";
    const deleted = "diff --git a/old.js b/old.js\ndeleted file mode 100644\n--- a/old.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone\n";

    expect(parseChangedFiles(added + twoHunks + deleted)).toEqual([
      { path: "new.js", changeType: "added", addedLines: [1, 2] },
      { path: "f.js", changeType: "modified", addedLines: [2, 3, 12] },
      { path: "old.js", changeType: "deleted", addedLines: [] },
    ]);
  });

  it("reads binary and empty files, with no added lines", () => {
    const patch =
      "diff --git a/img.png b/img.png\nindex 1..2 100644\nBinary files a/img.png and b/img.png differ\n" +
      "diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex 0..e69\n" +
      "diff --git a/i.png b/i.png\nnew file mode 100644\nindex 0..2\nBinary files /dev/null and b/i.png differ\n";

    expect(parseChangedFiles(patch)).toEqual([
      { path: "img.png", changeType: "modified", addedLines: [] },
      { path: "e.txt", changeType: "added", addedLines: [] },
      { path: "i.png", changeType: "added", addedLines: [] },
    ]);
  });

  it("reads paths with spaces, and unquotes git-quoted paths", () => {
    const quoted = 'diff --git "a/caf\\303\\251 \\"x\\".js" "b/caf\\303\\251 \\"x\\".js"\nindex 1..2 100644\n' + HUNK;

    expect(kinds(parseChangedFiles(modified("my dir/my file.js") + quoted))).toEqual([
      { path: "my dir/my file.js", changeType: "modified" },
      { path: 'café "x".js', changeType: "modified" },
    ]);
  });

  it("reads hunk lines that look like file headers as content", () => {
    const patch = "diff --git a/f.md b/f.md\n--- a/f.md\n+++ b/f.md\n@@ -1,2 +1,2 @@\n--- /dev/null\n keep\n+++ x\n";

    expect(parseChangedFiles(patch)).toEqual([{ path: "f.md", changeType: "modified", addedLines: [2] }]);
  });

  it("rejects diffs it can't review, without echoing the header", () => {
    const cases = {
      "plain diff": "--- a/x\n+++ b/x\n" + HUNK,
      "no a/ b/ prefixes": "diff --git x.js x.js\n--- x.js\n+++ x.js\n" + HUNK,
      "hunk counts": "diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1 +1,5 @@\n+b\n",
      rename: "diff --git a/x.js b/y.js\n",
      "quoted rename": 'diff --git "a/caf\\303\\251.txt" "b/other.txt"\n',
      copy: "diff --git a/x.js b/y.js\nsimilarity index 100%\ncopy from x.js\ncopy to y.js\n",
      "malformed header": "diff --git secret-a secret-b\n",
    };

    for (const [name, patch] of Object.entries(cases)) {
      expect(() => parseChangedFiles(patch), name).toThrow(StageError);
    }
    expect(() => parseChangedFiles(cases["malformed header"])).not.toThrow(/secret/);
  });
});
