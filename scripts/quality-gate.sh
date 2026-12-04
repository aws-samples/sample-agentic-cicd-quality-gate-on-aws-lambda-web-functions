#!/usr/bin/env bash

# Sends the branch diff to the quality gate and saves its reports; exits 0 only on a "pass" verdict.
# Calls, in order: GET /health, POST /review (streamed or buffered), POST /report.

set -uo pipefail

: "${TARGET_BRANCH:?}" "${AWS_REGION:?}" "${QUALITY_GATE_URL:?}"

RANGE="origin/${TARGET_BRANCH}...HEAD"

# stream (default): findings appear in the log as produces.
# buffered: one response at the end.
QUALITY_GATE_MODE="${QUALITY_GATE_MODE:-stream}"

# Prints one NDJSON event as a readable log line, [TYPE]: [SEVERITY] message.
EVENT_FORMAT='
  def where: .filePath + (if .line then ":\(.line)" else "" end);
  select(length > 0) | . as $raw | (try fromjson catch null) as $e
  | if ($e | type) != "object" then $raw
    elif $e.type == "progress" then "[PROGRESS]: \($e.message)"
    elif $e.type == "finding" then "[FINDING]: [\($e.finding.severity | ascii_upcase)] \($e.finding.message) (\($e.finding | where))"
    elif $e.type == "verdict" then "[VERDICT]: [\($e.verdict.status | ascii_upcase)] \($e.verdict.reason) (error: \($e.verdict.counts.error), warning: \($e.verdict.counts.warning), info: \($e.verdict.counts.info))"
    elif $e.type == "error" then "[ERROR]: \($e.message)"
    else $raw end'


fail() {
  echo "Quality gate failed: $1"
  if [ -f response-headers.txt ]; then
    local request_id
    request_id=$(awk 'tolower($1) == "lambda-web-request-id:" {print $2}' response-headers.txt | tr -d '\r' | tail -n 1)
    [ -n "${request_id}" ] && echo "Gate request ID: ${request_id}"
  fi
  exit 1
}


# Load AWS credentials
load_credentials() {
  if [ -z "${AWS_ACCESS_KEY_ID:-}" ]; then
    eval "$(aws configure export-credentials --format env)" \
      || fail "could not load AWS credentials from the provider chain"
  fi
  [ -n "${AWS_ACCESS_KEY_ID:-}" ] && [ -n "${AWS_SECRET_ACCESS_KEY:-}" ] \
    || fail "no AWS credentials available"
}


# Writes the credentials as a curl config.
quote() { local s="${1//\\/\\\\}"; printf '"%s"' "${s//\"/\\\"}"; }
curl_credentials() {
  printf 'user = %s\n' "$(quote "${AWS_ACCESS_KEY_ID}:${AWS_SECRET_ACCESS_KEY}")"
  if [ -n "${AWS_SESSION_TOKEN:-}" ]; then
    printf 'header = %s\n' "$(quote "x-amz-security-token: ${AWS_SESSION_TOKEN}")"
  fi
}


CONTENT_HASH_HEADER="x-amz-content-sha256: UNSIGNED-PAYLOAD"

# Check the URL, signature, and caller permissions with GET /health before sending the diff.
check_health() {
  local http_status

  http_status=$(curl_credentials | curl -sS --max-time 30 --retry 2 --retry-delay 2 -K - \
    --aws-sigv4 "aws:amz:${AWS_REGION}:lambda" \
    -H "${CONTENT_HASH_HEADER}" \
    -D response-headers.txt -o health.json -w '%{http_code}' \
    "${QUALITY_GATE_URL}/health") \
    || fail "health check could not reach ${QUALITY_GATE_URL}"

  [ "${http_status}" = "200" ] || fail "health check returned HTTP status ${http_status}"
  
  jq -e '.status == "ok"' health.json >/dev/null 2>&1 \
    || fail "health check returned an unexpected body"
  echo "Quality gate health check passed"
}


# Fetch the target branch from origin (GIT_DEPTH: "0" in GitLab).
fetch_target() {
  git fetch --quiet --no-tags origin "+refs/heads/${TARGET_BRANCH}:refs/remotes/origin/${TARGET_BRANCH}" \
    || fail "could not fetch ${TARGET_BRANCH} from origin"
}


# Write the diff of the branch against the target branch, minus the excluded files.
build_patch() {
  local pathspecs=(":/") pattern
  local config_file="${QUALITY_GATE_CONFIG:-$(dirname "${BASH_SOURCE[0]}")/quality-gate.config.json}"
  if [ -f "${config_file}" ]; then
    jq empty "${config_file}" 2>/dev/null || fail "${config_file} is not valid JSON"
    while IFS= read -r pattern; do
      [ -n "${pattern}" ] && pathspecs+=(":(exclude,top)${pattern}")
    done < <(jq -r '.exclude[]? // empty' "${config_file}")
  fi
  # The gate parses the a/ and b/ prefixes.
  git diff --no-renames --src-prefix=a/ --dst-prefix=b/ "${RANGE}" -- "${pathspecs[@]}" > changes.patch \
    || fail "git diff failed"
}


# Wrap the patch in the request body; the gate derives the changed files from the patch
build_request_body() {
  jq -n --rawfile patch changes.patch '{ diff: { patch: $patch } }' > request.json \
    || fail "could not build the request body"
}


call_gate() {
  if [ "${QUALITY_GATE_MODE}" = "buffered" ]; then call_gate_buffered; else call_gate_stream; fi
}

call_gate_stream() {
  curl_credentials | curl --no-buffer -sS --max-time 900 -K - \
    --aws-sigv4 "aws:amz:${AWS_REGION}:lambda" \
    -H "${CONTENT_HASH_HEADER}" \
    -H "Content-Type: application/json" \
    -D response-headers.txt \
    -X POST "${QUALITY_GATE_URL}/review" \
    --data-binary @request.json \
    | tee gate-output.ndjson | jq -R -r --unbuffered "${EVENT_FORMAT}"
  CURL_EXIT=${PIPESTATUS[1]}
}

call_gate_buffered() {
  local http_status
  rm -f review.json gate-output.ndjson
  http_status=$(curl_credentials | curl -sS --max-time 900 -K - \
    --aws-sigv4 "aws:amz:${AWS_REGION}:lambda" \
    -H "${CONTENT_HASH_HEADER}" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json" \
    -D response-headers.txt -o review.json -w '%{http_code}' \
    -X POST "${QUALITY_GATE_URL}/review" \
    --data-binary @request.json)
  CURL_EXIT=$?
  
  if [ "${http_status}" = "200" ]; then
    jq -c '{type: "verdict", verdict, findings}' review.json > gate-output.ndjson 2>/dev/null
  elif [ -s review.json ]; then
    # The gate's own errors carry "message". An error from the endpoint itself (a bad signature, the
    # rate limit) can carry "Message" instead, or not be JSON; then the event names the HTTP status.
    jq -c --arg status "${http_status}" '{type: "error", message: (.message // .Message // "HTTP \($status)")}' \
      review.json > gate-output.ndjson 2>/dev/null \
      || jq -nc --arg status "${http_status}" '{type: "error", message: "HTTP \($status)"}' > gate-output.ndjson
  fi
  jq -R -r "${EVENT_FORMAT}" gate-output.ndjson 2>/dev/null
}


# Fail unless the stream is a valid response ending in a verdict. A review that runs past the Web
# Function's request timeout is cut off with no verdict, so a cut-off stream names that likely cause.
check_response() {
  case "${CURL_EXIT}" in
    0) ;;
    28) fail "the review did not finish within the request timeout (LambdaTimeout)" ;;
    *) fail "curl exited with status ${CURL_EXIT}" ;;
  esac

  local http_status
  http_status=$(awk 'toupper($1) ~ /^HTTP\// {code=$2} END {print code}' response-headers.txt)
  [ "${http_status}" = "200" ] || fail "HTTP status ${http_status}"

  jq -e . gate-output.ndjson >/dev/null 2>&1 \
    || fail "response is empty or was cut off before the verdict, for example at the request timeout (LambdaTimeout)"

  LAST_EVENT=$(tail -n 1 gate-output.ndjson)
  case "$(printf '%s' "${LAST_EVENT}" | jq -r '.type')" in
    verdict) ;;
    error)   fail "gate returned an error event" ;;
    *)       fail "stream ended without a verdict, for example at the request timeout (LambdaTimeout)" ;;
  esac
}


# Save the JSON report from the verdict event in artifacts/, the folder the CI system uploads.
# It is also the body of the POST /report call below.
save_json_report() {
  mkdir -p artifacts && printf '%s' "${LAST_EVENT}" | jq '{verdict, findings}' > artifacts/quality-gate-report.json \
    || fail "could not save artifacts/quality-gate-report.json"
}


# Ask POST /report for the Markdown report of the same findings.
save_markdown_report() {
  local http_status
  http_status=$(curl_credentials | curl -sS --max-time 60 --retry 2 --retry-delay 2 -K - \
    --aws-sigv4 "aws:amz:${AWS_REGION}:lambda" \
    -H "${CONTENT_HASH_HEADER}" \
    -H "Content-Type: application/json" \
    -o artifacts/quality-gate-report.md -w '%{http_code}' \
    -X POST "${QUALITY_GATE_URL}/report" \
    --data-binary @artifacts/quality-gate-report.json) || http_status="none"
  if [ "${http_status}" != "200" ]; then
    local reason
    reason=$(jq -r '.message // .Message // empty' artifacts/quality-gate-report.md 2>/dev/null)
    echo "Warning: POST /report returned HTTP status ${http_status}${reason:+ (${reason})}; no Markdown report saved"
    rm -f artifacts/quality-gate-report.md
  fi
}


# Pass only when the verdict is "pass"
check_verdict() {
  local status
  status=$(printf '%s' "${LAST_EVENT}" | jq -r '.verdict.status')
  if [ -f artifacts/quality-gate-report.md ]; then
    echo "For every finding, with its guideline and suggested fix, see artifacts/quality-gate-report.md"
  else
    echo "For every finding, see artifacts/quality-gate-report.json"
  fi
  if [ "${status}" != "pass" ]; then
    fail "verdict is ${status}, with $(printf '%s' "${LAST_EVENT}" \
      | jq -r '.verdict.counts | "\(.error) error, \(.warning) warning, and \(.info) info finding(s)"')"
  fi
  echo "Quality gate PASSED!"
}


load_credentials
check_health
fetch_target
build_patch
build_request_body
call_gate
check_response
save_json_report
save_markdown_report
check_verdict
