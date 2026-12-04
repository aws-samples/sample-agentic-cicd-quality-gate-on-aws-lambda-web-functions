import { parsePatch, type StructuredPatch } from "diff";
import { StageError } from "../common/errors";
import type { ChangedFile } from "../common/types";

function malformed(): never {
  throw new StageError("request validation", "diff.patch is not a valid git diff");
}

// Strips git's a/ or b/ prefix. A path without it means the patch wasn't made with the script's
// --src-prefix=a/ --dst-prefix=b/.
function stripPrefix(name: string | undefined, prefix: "a/" | "b/"): string {
  return name?.startsWith(prefix) ? name.slice(prefix.length) : malformed();
}

// The new-file line numbers the hunks add or modify.
function addedLines(hunks: StructuredPatch["hunks"]): number[] {
  const lines: number[] = [];
  for (const hunk of hunks) {
    let newLineNo = hunk.newStart;
    for (const line of hunk.lines) {
      if (line.startsWith("+")) lines.push(newLineNo++);
      else if (!line.startsWith("-") && !line.startsWith("\\")) newLineNo++;
    }
  }
  return lines;
}

// Derives the changed files from a patch made with `git diff --no-renames --src-prefix=a/ --dst-prefix=b/`.
export function parseChangedFiles(patch: string): ChangedFile[] {
  let parsed: StructuredPatch[];
  try {
    parsed = parsePatch(patch);
  } catch {
    return malformed();
  }
  
  const files = parsed.filter(
    (p) => p.isGit || p.oldFileName !== undefined || p.newFileName !== undefined || p.hunks.length > 0,
  );
  return files.map((p): ChangedFile => {
    if (!p.isGit) return malformed();
    if (p.isDelete)
      return { path: stripPrefix(p.oldFileName, "a/"), changeType: "deleted", addedLines: [] };
    
    const path = stripPrefix(p.newFileName, "b/");
    if (!p.isCreate && p.oldFileName !== `a/${path}`)
      return malformed();
    
    return { path, changeType: p.isCreate ? "added" : "modified", addedLines: addedLines(p.hunks) };
  });
}
