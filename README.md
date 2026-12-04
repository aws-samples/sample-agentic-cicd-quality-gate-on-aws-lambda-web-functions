# Agentic CI/CD Quality Gate on AWS Lambda Web Functions

> **Important**: This sample is for demonstration and education, and is not ready for production use. Review [SECURITY.md](SECURITY.md) before you deploy it.

This sample adds an AI quality gate to your CI/CD pipeline that enforces your team's own engineering guidelines, written in natural language, such as "call the ledger only through `LedgerClient`" or "never log customer IDs". The gate fails the job when a change breaks a mandatory one, and it runs next to the scanners you already use.

The gate is an AI agent hosted on an [AWS Lambda Web Function](https://docs.aws.amazon.com/lambda/latest/dg/web-functions.html). It is a standard Node.js HTTP server that Lambda runs behind an HTTPS endpoint, which uses AWS Identity and Access Management (IAM) authentication. The guidelines stay where your team keeps them, such as Confluence, SharePoint, or Amazon S3, and an Amazon Bedrock Managed Knowledge Base indexes them. A CI job runs a shell script, such as the included `scripts/quality-gate.sh`, that sends the branch diff to the gate in a request signed with AWS Signature Version 4 (SigV4). The function retrieves the guidelines, asks a model on Amazon Bedrock to review the diff against them, and streams the response into the job log as the model produces it. The review ends with a `pass` or `fail` verdict, which sets the job's result, and the job saves a Markdown report that lists each finding with the violated guideline and a suggested fix. The sample is tested with GitLab CI/CD.

> **Note**: The sample creates AWS resources that you pay for while you use them. See [Costs](#costs) and [Clean up](#step-6-delete-the-stacks).

## Contents

- [Key features](#key-features)
- [Architecture](#architecture)
- [Repository structure](#repository-structure)
- [Prerequisites](#prerequisites)
- [Deployment and testing](#deployment-and-testing)
- [Usage](#usage)
- [Formats](#formats)
- [Monitoring and troubleshooting](#monitoring-and-troubleshooting)
- [Costs](#costs)
- [Security](#security)
- [License](#license)

## Key features

The gate turns guidelines in wikis and documents into checks that run on every push:

- **Rules in plain language.** No regular expressions or linter plugins; the wording of a rule sets its severity (see [Guidelines](#guidelines)).
- **Guidelines where they already live.** The [Bedrock Managed Knowledge Base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html) reads S3, Confluence, SharePoint, and other sources, and rules change without a redeploy.
- **Enforced, not advisory.** Fixed code turns findings into the verdict, and any error fails the job.
- **Streamed or buffered results.** Findings stream into the job log as they arrive, or come back in one JSON response for a CI system or proxy that can't pass a stream through. Either way, the job saves a JSON and a Markdown report.
- **Guideline set check.** `GET /guidelines/status` shows whether the knowledge base is ready for reviews and which documents it holds, before a pipeline fails (see [Check the guideline set](#check-the-guideline-set)).
- **Review exclusions.** Lock files, generated code, and other paths can be left out of the review in one config file (see [Client configuration](#client-configuration)).
- **Revisions and rollback.** Each deployment creates an immutable revision, so you can [roll back](https://docs.aws.amazon.com/lambda/latest/dg/web-functions-deployment.html) by routing traffic to one, without a redeploy.
- **Lightweight, portable, and private.** One .zip function with no VPC or vector store, called by one Bash script from any CI system for any language, and only the pipeline role can call it.

## Architecture

![Architecture of the CI/CD quality gate](architecture.png)

The sample has two parts: the solution and the test scaffolding.

| Part | What it does | Contains |
|---|---|---|
| **Solution** | Indexes the guidelines and reviews changes | `template.yaml`: solution stack template<br>`src/`: Web Function code<br>`scripts/quality-gate.sh`: CI client script<br>`scripts/quality-gate.config.json`: review exclusions |
| **Test scaffolding** | Provides sample guidelines and test changes | `samples/infra/guidelines-source.yaml`: test source stack<br>`samples/guidelines/`: sample guidelines<br>`samples/fixtures/`: bad and clean changes<br>`samples/.gitlab-ci.yml`: reference GitLab job |

If you already keep your guidelines in a source that the knowledge base can connect to (such as Amazon S3, Confluence, or SharePoint), and you want to use those for testing, you can skip the test scaffolding and deploy only `template.yaml`. Your source must meet the same requirements as the test source (see [Connect your own guideline source](#connect-your-own-guideline-source)), and your own CI job replaces the sample GitLab job (see [Use the gate in your own project](#use-the-gate-in-your-own-project)).

### How it works

**Guideline ingestion**

1. The operator keeps the guideline documents in a source that is connected to the knowledge base as a data source. The test uses an S3 bucket.
2. An ingestion job starts on the knowledge base: by hand, on a schedule, or on a change event from the source. The test stack starts one every 5 minutes.
3. The knowledge base parses, chunks, embeds, and indexes the documents in storage that Bedrock manages.
4. The operator calls `GET /guidelines/status` to check that the guideline set is ready, and which source documents it holds.

**Review**

5. The pipeline job gets temporary credentials for the pipeline role.
6. The pipeline job runs `scripts/quality-gate.sh`, which checks the gate's health with `GET /health`, then sends the branch diff to `POST /review`. The script signs each request with SigV4.
7. The function loads the guidelines from the knowledge base.
8. The function sends the guidelines and the diff to a model in Amazon Bedrock, which returns the findings.
9. The function returns a `pass` or `fail` verdict. The script saves the findings as a JSON report, and passes the job only on `pass`. The script prints each event in the job log as it arrives (in stream mode), or only the verdict (in buffered mode).
10. The script sends the findings to `POST /report` and saves the Markdown report that it returns.

The gate is fail-closed, so if any of steps 6 to 8 fails or times out, the review ends without a verdict, and the job fails.

For the request and response formats, the job log lines, and the reports, see [Formats](#formats).

> **Note: Why Web Function?** A Web Function runs a standard Node.js HTTP server behind a built-in HTTPS endpoint, with either IAM or application-managed authentication. It can stream its responses, run many requests at once in each execution environment, and scale to zero when it's idle. This fits the gate's review, which is one short, stateless request: a diff in, findings and a verdict out.

## Repository structure

```
agentic-cicd-quality-gate-on-aws-lambda-web-functions/
├── src/                             # Web Function app code (TypeScript)
│   ├── index.ts                     # Entry file: starts the HTTP server
│   ├── routes/                      # index.ts routes; one file per route
│   └── lib/
│       ├── common/                  # Configuration, errors, types
│       ├── http/                    # Request and response helpers
│       ├── validation/              # Request and diff validation
│       ├── guidelines/              # Guideline retrieval and status
│       ├── reasoning/               # Prompt and model streaming
│       ├── orchestration/           # Review flow
│       └── output/                  # Verdict and Markdown report
├── template.yaml                    # Solution stack template (AWS SAM)
├── scripts/
│   ├── quality-gate.sh              # CI client script
│   └── quality-gate.config.json     # Client config
├── test/unit/                       # Unit tests
├── test/integration/smoke.test.ts   # Smoke tests against a deployed gate
├── samples/                         # Test scaffolding
│   ├── guidelines/                  # Sample guidelines
│   ├── fixtures/                    # Bad and clean versions of a test app.js
│   ├── infra/guidelines-source.yaml # Test guideline source stack
│   └── .gitlab-ci.yml               # Reference GitLab job
├── package.json
├── tsconfig.json
├── SECURITY.md
└── architecture.png
```

## Prerequisites

- An AWS account with permissions to create the stack resources, including IAM roles.
- [AWS Command Line Interface (AWS CLI)](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) version 2.13 or later.
- [AWS Serverless Application Model (AWS SAM) CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) 1.170.0 or later.
- Node.js 24 and npm.
- Bash, git 2.28 or later, jq, and curl 7.87.0 or later.
- A Region with [Bedrock Managed Knowledge Bases](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-regions.html) and Lambda Web Functions (such as `us-east-1`).
- For an Anthropic Claude model, the one-time [use case form](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html) for your account. Amazon Bedrock enables model access automatically on first use.
- For the GitLab test, a GitLab project where you have the Maintainer role, with a runner that runs Docker images, and optionally the [GitLab CLI](https://docs.gitlab.com/cli/) (`glab`).

## Deployment and testing

This section deploys the solution and tests it. Run the commands from the repository root with your own AWS credentials, in one terminal, so the exported values carry from step to step.

### Deployment


#### Step 1: Build

Set AWS Region, and then check, test and build.

```bash
export AWS_REGION=us-east-1
npm ci && npm run typecheck && npm test && npm run build
```

You can deploy to any supported Region (see [Prerequisites](#prerequisites)). The steps use `us-east-1`. \
`npm test` runs the unit tests and skips the smoke tests until `QUALITY_GATE_URL` is set.

#### Step 2: Set principal for PipelineRole
Export the Amazon Resource Name (ARN) of the trusted principal. To use yourself, read your own ARN first:

```bash
CALLER_ARN=$(aws sts get-caller-identity --query Arn --output text)
echo "${CALLER_ARN}"

# An IAM user, if CALLER_ARN has the format arn:aws:iam::<account>:user/<name>
export TRUSTED_PRINCIPAL_ARN="${CALLER_ARN}"

# OR

# An assumed role, if CALLER_ARN has the format arn:aws:sts::<account>:assumed-role/<RoleName>/<session>
export TRUSTED_PRINCIPAL_ARN=$(aws iam get-role --query Role.Arn --output text \
  --role-name "$(echo "${CALLER_ARN}" | cut -d/ -f2)")
```
The pipeline role only trusts this principal. An AWS IAM Identity Center (SSO) session shows as an assumed role, and the trust policy needs the role's full ARN, which includes a path.

#### Step 3: Choose the model

List and choose the model that is active in your Region filtered by Provider (The commands use Anthropic).\
Export its ID and type (`inference-profile` for an ID with a geography prefix such as `us.`, or `foundation-model` for a bare model ID).
```bash
# Set the provider
PROVIDER=anthropic
```
```bash
# List the active inference profiles in your Region:
aws bedrock list-inference-profiles --output table \
  --query "inferenceProfileSummaries[?contains(inferenceProfileId, '.${PROVIDER}.') && status=='ACTIVE'].{Name: inferenceProfileName, ModelId: inferenceProfileId}"

# OR 

# List the active foundation models, with a bare on-demand ID, that can stream:
aws bedrock list-foundation-models --by-provider "${PROVIDER}" --by-inference-type ON_DEMAND --output table \
  --query "modelSummaries[?responseStreamingSupported && modelLifecycle.status=='ACTIVE'].{Name: modelName, ModelId: modelId}"
```

```bash
export MODEL_ID=<model ID>
export MODEL_ID_TYPE=inference-profile   # or foundation-model, for a bare model ID

# Send Hi to the model
aws bedrock-runtime converse --model-id "${MODEL_ID}" --query 'output.message.content[0].text' \
  --messages '[{"role":"user","content":[{"text":"hi"}]}]'
```

The gate works with any Amazon Bedrock model that supports streaming with the `ConverseStream` API, and is tested with Anthropic Claude models.

#### Step 4: Deploy the solution stack

```bash
sam deploy --stack-name quality-gate --template-file template.yaml \
  --capabilities CAPABILITY_IAM --resolve-s3 \
  --parameter-overrides ModelId="${MODEL_ID}" ModelIdType="${MODEL_ID_TYPE}" \
    PipelineRoleTrustedPrincipalArn="${TRUSTED_PRINCIPAL_ARN}"
```


The solution infrastructure `template.yaml` takes the following parameters. You can override them using `--parameter-overrides`.

| Parameter | Default | Purpose |
|---|---|---|
| `ModelId` | none | Model or inference profile ID |
| `ModelIdType` | `inference-profile` | Type of `ModelId`: `inference-profile` or `foundation-model` |
| `PipelineRoleTrustedPrincipalArn` | none | Who can assume the pipeline role |
| `MaxOutputTokens` | 4096 | Model output limit per review |
| `MaxKBChunks` | 100 | Max guideline chunks loaded from the knowledge base per review |
| `MaxInfoFindings` | 10 | Max `info` findings reported per review |
| `MaxPatchBytes` | 524288 (512 KiB) | Max size of the diff (in bytes) |
| `LambdaRateLimit` | 100 | Max number of requests per second |
| `LambdaTimeout` | 900 | Request timeout (in seconds) |


#### Step 5: Read the stack outputs

Export the outputs that the next steps use:

```bash
export QUALITY_GATE_URL=$(aws cloudformation describe-stacks --stack-name quality-gate --output text \
  --query "Stacks[0].Outputs[?OutputKey=='EndpointUrl'].OutputValue")

export PIPELINE_ROLE_ARN=$(aws cloudformation describe-stacks --stack-name quality-gate --output text \
  --query "Stacks[0].Outputs[?OutputKey=='PipelineRoleArn'].OutputValue")

export KB_ID=$(aws cloudformation describe-stacks --stack-name quality-gate --output text \
  --query "Stacks[0].Outputs[?OutputKey=='KnowledgeBaseId'].OutputValue")

export KB_ROLE=$(aws cloudformation describe-stacks --stack-name quality-gate --output text \
  --query "Stacks[0].Outputs[?OutputKey=='KnowledgeBaseRoleName'].OutputValue")
```

> **Note:** The knowledge base has no guideline source yet. Next section adds one.

### Testing

#### Step 6: Deploy the test guideline source

Deploy the test source stack, and export its outputs:

```bash
aws cloudformation deploy --stack-name quality-gate-guidelines \
  --template-file samples/infra/guidelines-source.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides KnowledgeBaseId="${KB_ID}" KnowledgeBaseRoleName="${KB_ROLE}"

# Read the outputs that the next steps use
export GUIDELINES_BUCKET=$(aws cloudformation describe-stacks --stack-name quality-gate-guidelines --output text \
  --query "Stacks[0].Outputs[?OutputKey=='GuidelinesBucketName'].OutputValue")

export DS_ID=$(aws cloudformation describe-stacks --stack-name quality-gate-guidelines --output text \
  --query "Stacks[0].Outputs[?OutputKey=='DataSourceId'].OutputValue")
```

The stack creates a private S3 bucket, adds a data source for it to the knowledge base, and starts an ingestion job every 5 minutes with an Amazon EventBridge Scheduler schedule.

#### Step 7: Upload the sample guidelines and ingest them

Upload the sample guidelines. The schedule ingests them within 5 minutes.

```bash
aws s3 sync samples/guidelines/ "s3://${GUIDELINES_BUCKET}/guidelines/" --delete
```

Optionally, run this command to start ingestion immediately.
```bash
aws bedrock-agent start-ingestion-job --knowledge-base-id "${KB_ID}" --data-source-id "${DS_ID}" \
  --query 'ingestionJob.[ingestionJobId,status]' --output text
```

> **Note:** If a scheduled job is already running, `start-ingestion-job` fails with a `ConflictException`. Check the latest job, and run the command again until it shows `COMPLETE`.

#### Step 8: Assume the pipeline role, and run the smoke tests

From this step on, the test mocks the CI job by calling the gate from your local shell. \
You can skip steps 8 to 12, and go directly to [Usage](#usage) to test the actual flow in GitLab.

> **Note: run the gate locally.** To try out guidelines, a model, or a prompt change more quickly, run the same bundle on your machine as a plain Node.js server: run `npm run build`, export `AWS_REGION`, `MODEL_ID`, and `KNOWLEDGE_BASE_ID` (the `KnowledgeBaseId` output), and run `npm start`. The server listens on `http://127.0.0.1:3000`, so set `QUALITY_GATE_URL` to that address to call it. It uses your own credentials, which need `bedrock:Retrieve` on the knowledge base and `bedrock:InvokeModelWithResponseStream` on the model, and it doesn't check signatures, so keep it on `127.0.0.1`.

\
The gate accepts only the pipeline role. Get its credentials in a child shell, so that they never replace your own.

```bash
# Start a child shell
$SHELL
```

```bash
# Get the pipeline role's credentials
read -r AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN < <(
  aws sts assume-role --role-arn "${PIPELINE_ROLE_ARN}" --role-session-name quality-gate-test \
    --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text)

export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN

aws sts get-caller-identity --query Arn --output text   # expect …:assumed-role/…PipelineRole…/quality-gate-test
```

Run the unit tests along with 7 smoke tests
```bash
npm test
```

Expect all tests to pass, with none skipped.

#### Step 9: Check the guideline set

Check that the knowledge base holds the sample guidelines:

```bash
curl -sS --aws-sigv4 "aws:amz:${AWS_REGION}:lambda" \
  --user "${AWS_ACCESS_KEY_ID}:${AWS_SECRET_ACCESS_KEY}" \
  -H "x-amz-security-token: ${AWS_SESSION_TOKEN}" \
  -H "x-amz-content-sha256: UNSIGNED-PAYLOAD" \
  "${QUALITY_GATE_URL}/guidelines/status"
```

Expect `"ready":true` and the three sample guideline files in `sources`. If `ready` is `false`, `reason` says why.

> **Note:** This test calls the guideline set check with the pipeline role's credentials for testing purpose only. Only the pipeline should assume the pipeline role. An operator checks the guideline set with their own credentials, and needs the identity policy in [Permission for an operator](#permission-for-an-operator).

#### Step 10: Review the bad change

This step runs the gate script on the sample application in `samples/fixtures/bad/app.js` the way a pipeline job does.
This application breaks three sample guidelines.
\
\
Create a new local repo, commit and review the bad change in a scratch repository.

```bash
# Create a temporary directory
REPO=$PWD SCRATCH=$(mktemp -d)

# Initialise test repo
cd "$SCRATCH" && git init -q -b main && git commit -q --allow-empty -m base && git remote add origin "$SCRATCH"

# Create a feature branch
git switch -q -c feature

# Copy the bad application from fixture
mkdir -p test-app && cp "$REPO/samples/fixtures/bad/app.js" test-app/app.js

# Commit the test changes
git add test-app && git commit -q -m "bad change"
```

Run the `quality-gate.sh` in default mode (streamed mode)
```bash
TARGET_BRANCH=main "$REPO/scripts/quality-gate.sh"; echo "exit code: $?"
```

Expect `[FINDING]: [ERROR]` lines for `test-app/app.js` as soon as they are sent.
And at end, `[VERDICT]: [FAIL]`, and exit code 1, with the reports in the scratch repository's `artifacts/`.

#### Step 11: Review the clean change

Commit and review the clean change in the scratch repository.

```bash
# Copy the clean application from the fixture
cp "$REPO/samples/fixtures/clean/app.js" test-app/app.js

# Commit the changes
git commit -qam "clean change"
```

Run the `quality-gate.sh` in buffered mode
```bash
QUALITY_GATE_MODE=buffered TARGET_BRANCH=main "$REPO/scripts/quality-gate.sh"; echo "exit code: $?"
```

Expect only `[VERDICT]: [PASS]` and exit code 0, with no streaming of intermediate outputs.
The reports will be in the scratch repository's `artifacts/`.

#### Step 12: Clean up

Delete the scratch repository, go back to this repository, and leave the child shell, so your own credentials are back:

```bash
cd "$REPO" && rm -rf "$SCRATCH"
exit
```

The next section will be using the deployed solution to run test in a GitLab job. \
If you want to skip the test and delete the test guideline source and the solution stack, see [Delete the stacks](#step-6-delete-the-stacks).

## Usage

This test runs the real flow: a push to a branch starts a pipeline whose job calls the gate.

Complete [Testing](#testing) steps 6 and 7 first. The job runs the branch's own `scripts/quality-gate.sh` and compares the branch with the project's default branch, which must hold this repository's code, pushed, without a `.gitlab-ci.yml` at the root.

### Step 1: Add the pipeline role's credentials to GitLab

Start a child shell and get the pipeline role's credentials, as in [Testing step 8](#step-8-assume-the-pipeline-role-and-run-the-smoke-tests).


In the child shell, from the repository, add the three credentials as CI/CD variables with the [GitLab CLI](https://docs.gitlab.com/cli/) (`glab`), signed in to your GitLab instance:

```bash
printf '%s' "${AWS_ACCESS_KEY_ID}" | glab variable set AWS_ACCESS_KEY_ID --masked --hidden
printf '%s' "${AWS_SECRET_ACCESS_KEY}" | glab variable set AWS_SECRET_ACCESS_KEY --masked --hidden
printf '%s' "${AWS_SESSION_TOKEN}" | glab variable set AWS_SESSION_TOKEN --masked --hidden
```

Masked and hidden visibility can be set only when a variable is created. Leave the variables unprotected, because the test branch isn't protected.

> **Note:** Don't pass the credentials as variables when you run a pipeline or a manual job; those values aren't masked ([Pipeline security](https://docs.gitlab.com/ci/pipeline_security/)).

### Step 2: Push a test branch without a pipeline

Create a test branch from the default branch, and push it.

```bash
DEFAULT_BRANCH=$(git remote show origin | sed -n 's/.*HEAD branch: //p')

git switch "${DEFAULT_BRANCH}" && git pull

git switch -c quality-gate-ci-test && git push -u origin quality-gate-ci-test
```
The branch has no `.gitlab-ci.yml` at the root, so no pipeline runs.

### Step 3: Push the job and the bad change

Add the job and the bad change in one commit, and push it. \
The job file holds the two values that aren't secret, `QUALITY_GATE_URL` (the `EndpointUrl` output) and `AWS_REGION` (the stack's Region), so set them first from the values exported in this shell:

```bash
cp samples/.gitlab-ci.yml .gitlab-ci.yml

# Add stack's endpoint URL and Region
sed -i.bak \
  -e "s|https://<EndpointUrl>|${QUALITY_GATE_URL}|" \
  -e "s|AWS_REGION: us-east-1|AWS_REGION: ${AWS_REGION}|" \
  .gitlab-ci.yml
rm .gitlab-ci.yml.bak
grep -E "AWS_REGION:|QUALITY_GATE_URL:" .gitlab-ci.yml    # check both values

# Add the bad change
mkdir -p test-app && cp samples/fixtures/bad/app.js test-app/app.js

# Commit and push the changes
git add .gitlab-ci.yml test-app && git commit -m "Quality gate test: bad change" && git push
```

The `quality-gate` job should fail, with `[FINDING]: [ERROR]` lines for `test-app/app.js`, `[VERDICT]: [FAIL]` in the job log, and the reports in the job artifacts.

### Step 4: Push the clean change, in buffered mode

Replace the bad change with the clean one, switch the job to buffered mode by turning on the commented `QUALITY_GATE_MODE: buffered` line in `.gitlab-ci.yml`, and push:

```bash
cp samples/fixtures/clean/app.js test-app/app.js

# Turn on buffered mode
sed -i.bak 's|# QUALITY_GATE_MODE: buffered|QUALITY_GATE_MODE: buffered|' .gitlab-ci.yml
rm .gitlab-ci.yml.bak
grep "QUALITY_GATE_MODE" .gitlab-ci.yml    # check: no "#" in front

git add .gitlab-ci.yml test-app && git commit -m "Quality gate test: clean change, buffered" && git push
```

The job log shows no `[PROGRESS]` or `[FINDING]` lines, only the verdict at the end: `[VERDICT]: [PASS]`, and the job passes.

### Step 5: Clean up the GitLab test

In the same child shell, delete the test branch and the three credential variables. Then leave the child shell, so your own credentials are back:

```bash
git switch "${DEFAULT_BRANCH}"
git branch -D quality-gate-ci-test
git push origin --delete quality-gate-ci-test

# Delete variables
for name in AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN; do glab variable delete "$name"; done
exit
```
The branch's pipelines and their job artifacts stay in GitLab until they expire; to remove them now, delete each one under **Build > Pipelines**.

### Step 6: Delete the stacks

To avoid ongoing charges, delete the stacks if you no longer need them.

Delete the test guideline source.

```bash
# Empty the bucket
aws s3 rm "s3://${GUIDELINES_BUCKET}" --recursive

# Delete the testing stack
aws cloudformation delete-stack --stack-name quality-gate-guidelines
aws cloudformation wait stack-delete-complete --stack-name quality-gate-guidelines

# Delete the solution stack
sam delete --stack-name quality-gate
```

> **Note:** `sam delete` doesn't remove the shared SAM CLI bucket `aws-sam-cli-managed-default-*`.

### Use the gate in your own project

Add a job to your project's `.gitlab-ci.yml` that runs `bash scripts/quality-gate.sh`, with the script copied into your repository. The job needs:

- **An image** with Bash, git, jq, and curl 7.87.0 or later.
- **A rule that skips the default branch,** because a diff of the default branch against itself is empty, and the gate rejects it.
- **`GIT_DEPTH: "0"`,** the full git history, so the script can find the merge base.
- **`TARGET_BRANCH`,** the branch to compare with, such as `$CI_DEFAULT_BRANCH`.
- **`AWS_REGION`,** the Region of the solution stack.
- **`QUALITY_GATE_URL`,** the `EndpointUrl` output.
- **`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_SESSION_TOKEN`,** as masked and hidden CI/CD variables. They are credentials of the pipeline role, which only the principal in the stack's `PipelineRoleTrustedPrincipalArn` can get (see [Pipeline credentials](#pipeline-credentials)).
- **`artifacts/` as job artifacts,** where the script writes both reports.
- **Optional: `QUALITY_GATE_MODE: buffered`,** if a proxy can't pass a stream through.
- **Optional: `scripts/quality-gate.config.json`,** to leave files such as generated code out of the review (see [Client configuration](#client-configuration)).

The script reads its settings from these variables, so it runs the same way in another CI system.

Know these limits before you rely on the gate:

- **The job blocks a merge only if the project requires it** with **Pipelines must succeed**.
- **A wrong finding has no built-in override.** A false `error` fails the job until the rule or the code changes.
- **A large diff costs more, and can fail.** A diff over `MaxPatchBytes` (512 KiB by default) is rejected, and a large one can reach `MaxOutputTokens` or `LambdaTimeout`.

#### Pipeline credentials

The gate accepts requests from one identity, the pipeline role (`PipelineRoleArn` output). Only the principal in `PipelineRoleTrustedPrincipalArn` can assume it.

> **Note: pipeline credentials are added by hand.** In this sample, someone assumes the pipeline role and adds the temporary credentials to the CI system as masked and hidden variables. Jobs fail with HTTP 403 after one hour until someone refreshes them. This suits a trial only: a pipeline that runs unattended needs credentials that the CI system issues per job. Never put long-lived access keys in CI/CD variables.

A client other than the script must sign each request with SigV4 for the service `lambda` and send an `x-amz-content-sha256` header; the script sends `UNSIGNED-PAYLOAD`.

#### Connect your own guideline source

The gate works with any source the knowledge base can ingest, such as Confluence or SharePoint, and the solution stack doesn't change. To connect a source:

1. Add a [data source](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-connect-ds.html) to the knowledge base (`KnowledgeBaseId` output). Don't set a chunking strategy.
2. Give the knowledge base role (`KnowledgeBaseRoleName` output) only what the connector needs ([permissions](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-permissions.html)).
3. Start an ingestion job whenever the guidelines change.

#### Size of the guideline set

The gate sends every guideline to the model on every review, up to `MaxKBChunks` chunks (default 100, the API maximum). The design limit is about **1,000 lines of guidelines**, about 150 rules; the more rules one prompt holds, the more likely the model misses one, so check the findings on your own rules. A review fails closed when the knowledge base returns a full page of `MaxKBChunks` chunks, because the set may then be larger than one review can load.

Past that limit, a review has to load only part of the guidelines, for example with a query built from the change, metadata filters, or reranking. This sample doesn't do that.

#### Check the guideline set

A review fails closed when the knowledge base returns no guidelines, for example after a failed sync. `GET /guidelines/status` finds this before a pipeline does. It makes the same `Retrieve` call as a review and returns whether the set is ready and which source documents it holds. Call it after each ingestion job, as in [step 9](#step-9-check-the-guideline-set).

##### Permission for an operator

Only the pipeline should assume the pipeline role. For an operator to check the guideline set with their own credentials, their role or user needs this statement in its identity policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "lambda:InvokeWebFunctionEndpoint",
      "Resource": "arn:aws:lambda:<Region>:<account ID>:web-function/<function name>/endpoint/prod"
    }
  ]
}
```

IAM allows or denies the whole endpoint, not one route, so this statement also lets the operator call `/review`, which runs the model.

#### Get one JSON response

To get one JSON body instead of the stream, set `QUALITY_GATE_MODE=buffered` for the script, as in [step 11](#step-11-review-the-clean-change).

## Formats

### Review

`POST /review` reviews a diff against the guideline set, and returns the findings and a `pass` or `fail` verdict.

#### Request

```json
{
  "diff": {
    "patch": "diff --git a/src/config.js b/src/config.js\n…"
  }
}
```

| Field | Meaning |
|---|---|
| `diff.patch` | Required, not blank. A unified diff from `git diff --no-renames` |

#### Response

##### Buffered mode

The response is one JSON object with the final event's `verdict` and `findings`, which is also the [JSON report](#markdown-report):

```json
{
  "verdict": {
    "status": "fail",
    "reason": "1 error finding(s)",
    "counts": { "info": 0, "warning": 0, "error": 1 }
  },
  "findings": [
    {
      "severity": "error",
      "filePath": "src/refund.js",
      "line": 4,
      "message": "Logs the customer ID",
      "guideline": "Never log customer IDs",
      "suggestedFix": "Log customerRef(req.body.customerId) instead",
      "citationUri": "s3://…/guidelines/data-handling.md"
    }
  ]
}
```

The script saves the body in `review.json`, and the JSON report in `artifacts/quality-gate-report.json`.

##### Streamed mode

The response is an NDJSON stream (`application/x-ndjson`), one JSON event per line, and the last line is a `verdict` or an `error` event:

```json
{"type":"progress","message":"Retrieved 3 guideline chunk(s)"}
{"type":"finding","finding":{...}}
{"type":"verdict","verdict":{"status":"fail","reason":"1 error finding(s)","counts":{"info":0,"warning":0,"error":1}},"findings":[…]}
```

A failed review ends with an `error` event instead of a verdict.

The script saves the events in `gate-output.ndjson`, and the last event's `verdict` and `findings` as the JSON report in `artifacts/quality-gate-report.json`.

| Field | Meaning |
|---|---|
| `type` | Stream only: `progress`, `finding`, `verdict`, or `error` |
| `message` | In a `progress` event, a status line for the job log. In an `error` event, why the review failed, as in the [error body](#error-body) |
| `verdict` | The [verdict](#verdict) |
| `findings` | Accepted [findings](#finding), including at most `MaxInfoFindings` (default 10) `info` findings |

| Status | When |
|---|---|
| 200 | Stream: always, because the status is sent before the review starts; read the last event. Buffered: the review finished, with `pass` or `fail` |
| 400 | Buffered: the body is invalid, for example an empty patch or one over `MaxPatchBytes` |
| 500 | Buffered: the gate's configuration is missing, the model call failed, or the model's answer reached `MaxOutputTokens` or ended early |
| 502 | Buffered: the knowledge base call failed, returned no guidelines, or returned a full page of `MaxKBChunks` chunks |

The script prints each event in the job log as one line:

```text
[PROGRESS]: Retrieved 3 guideline chunk(s)
[FINDING]: [ERROR] Logs the customer ID (src/refund.js:4)
[VERDICT]: [FAIL] 1 error finding(s) (error: 1, warning: 0, info: 0)
For every finding, with its guideline and suggested fix, see artifacts/quality-gate-report.md
```

In buffered mode, the log has only the last two lines.

### Guideline set status

`GET /guidelines/status` reports whether the guideline set is ready for reviews and which source documents it holds.

#### Request

The request has no body and no parameters.

#### Response

```json
{
  "ready": true,
  "sources": [
    "s3://…/guidelines/change-management.md",
    "s3://…/guidelines/data-handling.md",
    "s3://…/guidelines/service-conventions.md"
  ]
}
```

A set that isn't ready, for example after a failed sync:

```json
{
  "ready": false,
  "reason": "the knowledge base returned no guidelines",
  "sources": []
}
```

| Field | Meaning |
|---|---|
| `ready` | `true` when a review can load the whole set |
| `reason` | Only when `ready` is `false`, in the same words as the review error: `the knowledge base returned no guidelines`, or `the guideline corpus is larger than one review can load` (a full page of `MaxKBChunks` chunks) |
| `sources` | Each source document that the knowledge base returned, sorted, so you can check that every guideline file was ingested |

| Status | When |
|---|---|
| 200 | The check ran, whether the set is ready or not, so read `ready` |
| 500 | The gate's configuration is missing |
| 502 | The knowledge base call failed |

The script doesn't call this route, so it writes no file.

### Markdown report

`POST /report` turns the findings of a finished review into the Markdown report.

#### Request

The body is the JSON report, `artifacts/quality-gate-report.json`, which the script saves from `/review` (see the buffered sample in [Review](#review)).

| Field | Meaning |
|---|---|
| `findings` | Required array of at most 1,000 [findings](#finding) |
| `verdict` | Ignored. The gate recomputes the verdict from the findings, so a client that edits the findings only changes its own report |

The whole body is at most 8 MiB. The gate drops any other field.

#### Response

The body is Markdown (`text/markdown; charset=utf-8`), with the file name `quality-gate-report.md` in `Content-Disposition`.

```markdown
# Review result: FAIL

| **Error** | **Warning** | **Info** |
|---|---|---|
| 1 | 0 | 0 |

## Findings

| **#** | **Severity** | **Location** | **Finding** | **Guideline** | **Suggested fix** | **Source** |
|---|---|---|---|---|---|---|
| 1 | ERROR | `src/refund.js:4` | Logs the customer ID | Never log customer IDs | Log customerRef(req.body.customerId) instead | data-handling.md |
```

| Part | Meaning |
|---|---|
| Title | The recomputed verdict |
| Counts table | The number of findings of each severity |
| Findings table | One row per finding, errors first, then warnings, then info, or `No findings.` |
| `Location` | `filePath`, and `:line` when the finding has a line |
| `Finding`, `Guideline`, `Suggested fix` | The finding's `message`, `guideline`, and `suggestedFix` |
| `Source` | The file name of `citationUri`, as a link when it is an `https://` URI |

| Status | When |
|---|---|
| 200 | The report was built |
| 400 | The body is invalid, isn't JSON, or is over 8 MiB |
| 500 | An unexpected error |

The script saves the answer as `artifacts/quality-gate-report.md`. On any other status it prints a warning, saves no Markdown report, and leaves the job result unchanged.

### Health check

`GET /health` answers without calling any AWS service or reading configuration.

#### Request

The request has no body and no parameters.

#### Response

```json
{"status":"ok"}
```

| Field | Meaning |
|---|---|
| `status` | Always `ok` |

| Status | When |
|---|---|
| 200 | The request reached the gate |

The script calls this route before `/review`, and saves the body in `health.json`.

### Guidelines

Guidelines are plain prose with no fixed format, so you can copy rules from a wiki as they are. The model sets the severity of a finding from how strongly the broken rule is worded, in capitals or not:

| Wording in the rule | Severity |
| --- | --- |
| A requirement or prohibition: MUST, MUST NOT, SHALL, must, never, always, do not, is not allowed, only | `error` (fails the gate) |
| A recommendation: SHOULD, SHOULD NOT, should, prefer, avoid, is recommended | `warning` |
| Optional or descriptive: MAY, may, can, consider, or no stated obligation | `info` (report only, at most `MaxInfoFindings`, default 10) |

When the wording is unclear, the model uses `warning`, which doesn't fail the gate. RFC 2119 keywords in capitals give the most predictable result, but they aren't required; the sample guidelines use plain wording.

### Client configuration

To leave files out of the review, list git pathspecs in the `exclude` array of `scripts/quality-gate.config.json`. Patterns match from the repository root. Excluding generated code keeps it out of the diff the gate sends, which saves model tokens and avoids findings on code nobody edits by hand.

```json
{ "exclude": ["package-lock.json", "dist/**", "*.min.js"] }
```

### Common objects

#### Finding

One finding of a review. It appears in `/review` responses and the JSON report, and in the `/report` request.

| Field | Meaning |
|---|---|
| `severity` | `error` fails the gate, and `warning` and `info` don't. The wording of the rule sets it (see [Guidelines](#guidelines)) |
| `filePath` | A file that the diff adds or modifies. The gate drops a finding on any other file, and reports the number of dropped `error` and `warning` findings in a `progress` event |
| `line` | Optional. The line in the new file, present only when it is an added line of the diff; otherwise the finding is for the whole file |
| `message` | What the change does against the rule |
| `guideline` | Optional. The model's own wording of the rule, which can paraphrase or shorten it, so treat it as a pointer; the authoritative text is in the source document. The verdict never depends on it |
| `suggestedFix` | Optional. How to fix the change |
| `citationUri` | Optional. The source document of the rule, from the knowledge base |

#### Verdict

The result of a review. It appears in the `/review` responses and the JSON report.

```json
{
  "status": "fail",
  "reason": "1 error finding(s)",
  "counts": { "info": 0, "warning": 0, "error": 1 }
}
```

| Field | Meaning |
|---|---|
| `status` | `fail` when any accepted finding is an `error`, otherwise `pass` |
| `reason` | The number of `error` findings |
| `counts` | The number of accepted findings of each severity |

#### Error body

The body of every error that the gate returns as JSON, with a status other than 200, except 404, whose message is `Not found`. A streamed review sends the same `message` in an `error` event instead.

```json
{ "message": "Review failed at stage 'guideline retrieval': the knowledge base returned no guidelines" }
```

| Field | Meaning |
|---|---|
| `message` | `<Action> failed at stage '<stage>': <rule>`. The action is `Review`, `Report`, or `Status`; the stage is `request validation`, `guideline retrieval`, `reasoning`, or `internal`. It names the broken rule but never repeats the request's content |

### Common status codes

These status codes can come from any route:

| Status | When |
|---|---|
| 403 | The Lambda endpoint rejects the request before it reaches the gate: it isn't signed, lacks `x-amz-content-sha256`, has expired credentials, comes from a caller without permission, or is signed for another Region |
| 404 | The gate has no route for the method and path, for example when `QUALITY_GATE_URL` ends with `/` |
| 429 | The endpoint reached `LambdaRateLimit` or the account's Web Functions quota |

The body of an error from the gate is an [error body](#error-body). The script saves the headers of its latest response in `response-headers.txt`, and prints the `lambda-web-request-id` from it when it fails. The sample job uploads only `artifacts/`.

## Monitoring and troubleshooting

When the job fails after it reached the gate, `scripts/quality-gate.sh` prints `Gate request ID: …`, the `lambda-web-request-id` of the request. Search for it in the log group from the `LogGroupName` output.

| Symptom | Likely cause |
|---|---|
| `Review failed at stage 'reasoning': model invocation failed` | The function can't call the model. Check the model ID, Region, lifecycle status, and whether it needs an inference profile (see [step 3](#step-3-choose-the-model)). Test it with `aws bedrock-runtime converse --model-id <ModelId> --messages '[{"role":"user","content":[{"text":"hi"}]}]'` |
| Access error from `aws bedrock-runtime converse` in [step 3](#step-3-choose-the-model) | For an Anthropic model, an access error usually means the use case form isn't submitted yet (see [Prerequisites](#prerequisites)) |
| `Review failed at stage 'reasoning': model output reached the token limit` | The model's reply reached `MaxOutputTokens` before it listed every finding, so the review failed instead of passing with findings missing. Raise `MaxOutputTokens`, within the model's own output limit |
| `Review failed at stage 'guideline retrieval': knowledge base retrieval failed` | The execution role can't reach the knowledge base, or it is in another Region. Both are created in the same stack, so this points to an IAM or Region problem |
| `health check returned HTTP status 403` or `HTTP status 403` | The request isn't signed or lacks the `x-amz-content-sha256` header, the credentials expired, the caller has no permission to call the endpoint, or `AWS_REGION` isn't the function's Region |
| `HTTP status 429` | The endpoint reached `LambdaRateLimit`, or the account's Web Functions quota. The `lambda-web-error-type` response header names the limit. A new Web Function can also get `Platform.EndpointConcurrentInitThrottle` when too many execution environments start at once |
| `Review failed at stage 'request validation': diff.patch must be a non-empty string` | The branch has no changes against the target branch |
| `could not fetch <target> from origin`, or `git diff failed` | The target branch isn't pushed, or the job lacks full history, so git can't find the merge base. Keep `GIT_DEPTH: "0"` |
| `assume-role` returns `AccessDenied` | Your identity isn't `PipelineRoleTrustedPrincipalArn`. Deploy again with it set to your role or user ARN, including the path of an IAM Identity Center role ([step 2](#step-2-set-principal-for-pipelinerole)) |
| Ingestion job `FAILED`, a failed document count above 0, or no documents indexed | Read `failureReasons` from `aws bedrock-agent get-ingestion-job`. Common causes: the files aren't under `guidelines/`, the knowledge base role lacks read access to the source (the test stack grants it), the bucket is in another Region, or it is encrypted with an AWS Key Management Service (AWS KMS) key that the knowledge base role can't use (add `kms:Decrypt` on that key to the role) |
| `Warning: POST /report returned HTTP status … (…); no Markdown report saved` | The script couldn't get the Markdown report from `/report`; the gate's reason is in the parentheses. If the deployed gate is older than the script, run `npm run build` and `sam deploy` again ([step 4](#step-4-deploy-the-solution-stack)). `quality-gate-report.json` is still saved, and the job result is unchanged. Rebuild the Markdown later with [`/report`](#markdown-report) |

## Costs

You are responsible for the cost of the AWS services you use. Apart from storage, you pay for use:

- **Amazon Bedrock models:** the input and output tokens of the chosen model, per review. Every review sends the whole guideline set as input, so the cost grows with the size of the guidelines and of the diff.
- **Amazon Bedrock Managed Knowledge Base:** storage of the ingested raw data per month, and each `Retrieve` call (one per review, and one per guideline set check). Managed parsing, embedding, and reranking have no extra charge. A guideline set of a few kilobytes costs little to store.
- **AWS Lambda Web Functions:** requests, the CPU time the code actively uses, the memory each execution environment consumes for as long as it runs, and data transfer. A review spends most of its time waiting on Bedrock, which uses little CPU, and several reviews share one environment.
- **Test stack:** one EventBridge Scheduler invocation and one ingestion job every 5 minutes; a job with no changes processes nothing.
- **Amazon S3 and Amazon CloudWatch Logs:** the test guideline objects, the Web Function code bucket, deployment artifacts, and logs (kept 30 days).

See [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/), [Amazon S3 pricing](https://aws.amazon.com/s3/pricing/), [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/), [Amazon EventBridge pricing](https://aws.amazon.com/eventbridge/pricing/), [Amazon CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/), and the [AWS Pricing Calculator](https://calculator.aws/).

## Security

See [SECURITY.md](SECURITY.md) for the security controls in this sample, the items to review before you use it in production, and how to report a security issue.

## License

This library is licensed under the MIT-0 License. See the [LICENSE](LICENSE) file.
