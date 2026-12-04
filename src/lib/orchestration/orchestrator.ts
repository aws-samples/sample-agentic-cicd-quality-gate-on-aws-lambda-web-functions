import type { Config } from "../common/config";
import { StageError } from "../common/errors";
import type {
  ChangedFile,
  CodeDiff,
  Emit,
  Finding,
  GuidelineSet,
  ReasoningInput,
  ReviewResult,
} from "../common/types";
import { evaluateVerdict } from "../output/verdict";
import type { GuidelineRetrievalService } from "../guidelines/retrieval";
import type { ReasoningService } from "../reasoning/service";
import { checkGuidelineSet } from "../guidelines/status";


export type Orchestrator = (diff: CodeDiff, emit: Emit, signal: AbortSignal) => Promise<ReviewResult>;


// Finds the added or modified file the model's filePath names.
function findChangedFile(modelPath: string, diff: CodeDiff): ChangedFile | undefined {
  const p = modelPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  const files = diff.changedFiles.filter((c) => c.changeType !== "deleted");
  return (
    files.find((c) => p === `b/${c.path}`) ??
    files.find((c) => p === c.path) ??
    files.find((c) => p === `a/${c.path}`)
  );
}


// Builds the finding the report uses from one the model wrote
function toReportFinding(candidate: Finding, file: ChangedFile, guidelines: GuidelineSet): Finding {
  const citationUri = candidate.chunkId
    ? guidelines.chunks.find((c) => c.id === candidate.chunkId)?.sourceUri
    : undefined;
  const finding: Finding = {
    severity: candidate.severity,
    filePath: file.path,
    message: candidate.message,
  };
  if (candidate.line !== undefined && file.addedLines.includes(candidate.line)) finding.line = candidate.line;
  if (candidate.suggestedFix !== undefined) finding.suggestedFix = candidate.suggestedFix;
  if (candidate.guideline !== undefined) finding.guideline = candidate.guideline;
  if (citationUri !== undefined) finding.citationUri = citationUri;
  return finding;
}

export function createOrchestrator(
  retrieval: GuidelineRetrievalService,
  reasoning: ReasoningService,
  config: Pick<Config, "maxInfoFindings" | "modelId">,
): Orchestrator {
  return async (diff, emit, signal) => {

    // One Retrieve call. A failure, an empty set, or a full page throws (fail closed).
    const page = await retrieval.retrieve(signal);
    const reason = checkGuidelineSet(page);
    if (reason !== undefined) throw new StageError("guideline retrieval", reason);
    
    const guidelines: GuidelineSet = { chunks: page.chunks };
    
    emit({
      type: "progress",
      message: `Retrieved ${guidelines.chunks.length} guideline chunk(s)`,
    });

    
    const accepted: Finding[] = [];
    let infoCount = 0;
    const input: ReasoningInput = {
      diff,
      guidelines,
      modelId: config.modelId,
      maxInfoFindings: config.maxInfoFindings,
    };

    
    let outsideChange = 0;
    for await (const candidate of reasoning.reviewStream(input, signal)) {
      // A finding on a file the change didn't add or modify is dropped, and doesn't count toward the cap.
      const file = findChangedFile(candidate.filePath, diff);
      if (!file) {
        if (candidate.severity === "error" || candidate.severity === "warning") outsideChange += 1;
        continue;
      }

      if (candidate.severity === "info" && infoCount >= config.maxInfoFindings) continue;

      // Resolve the guideline source and drop the model's chunkId.
      const finding = toReportFinding(candidate, file, guidelines);
      accepted.push(finding);
      if (finding.severity === "info") {
        // Info findings are not streamed; they appear only in the verdict event.
        infoCount++;
      } else {
        emit({ type: "finding", finding });
      }
    }

    // Surface dropped error/warning findings in the job log before the verdict.
    // They do not change the verdict.
    if (outsideChange > 0) {
      emit({
        type: "progress",
        message: `Note: ${outsideChange} error or warning finding(s) named no file this change adds or modifies and were not counted.`,
      });
    }

    // The verdict event carries only the accepted findings
    const verdict = evaluateVerdict(accepted);
    emit({ type: "verdict", verdict, findings: accepted });

    return { verdict, findings: accepted };
  };
}
