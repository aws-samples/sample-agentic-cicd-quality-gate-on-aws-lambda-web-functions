import type { Finding, ReviewResult, Severity } from "../common/types";


const SEVERITY_ORDER: readonly Severity[] = ["error", "warning", "info"];


function cell(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
}

// A text cell.
function text(value: string | undefined): string {
  return cell(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function location(f: Finding): string {
  const where = cell(f.line !== undefined ? `${f.filePath}:${f.line}` : f.filePath);
  return where.includes("`") ? text(where) : `\`${where}\``;
}

// The guideline document, by its file name.
function source(uri: string | undefined): string {
  if (!uri) return "";
  const name = text(uri.split("/").pop() || uri);
  if (!uri.startsWith("https://")) return name;
  return `[${name}](<${uri.replace(/[<>\s|]/g, (c) => encodeURIComponent(c))}>)`;
}

// Renders the Markdown report
export function renderMarkdown({ verdict, findings }: ReviewResult): string {
  const ordered = [...findings].sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity),
  );
  const { error, warning, info } = verdict.counts;

  const lines: string[] = [
    `# Review result: ${verdict.status.toUpperCase()}`,
    "",
    "| **Error** | **Warning** | **Info** |",
    "|---|---|---|",
    `| ${error} | ${warning} | ${info} |`,
    "",
    "## Findings",
    "",
  ];

  if (ordered.length === 0) {
    lines.push("No findings.");
  } else {
    lines.push(
      "| **#** | **Severity** | **Location** | **Finding** | **Guideline** | **Suggested fix** | **Source** |",
      "|---|---|---|---|---|---|---|",
    );
    for (const [i, f] of ordered.entries()) {
      lines.push(
        `| ${i + 1} | ${f.severity.toUpperCase()} | ${location(f)} | ${text(f.message)} | ${text(f.guideline)} | ${text(f.suggestedFix)} | ${source(f.citationUri)} |`,
      );
    }
  }

  return lines.join("\n") + "\n";
}
