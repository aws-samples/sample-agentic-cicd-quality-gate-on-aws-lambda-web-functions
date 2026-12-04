# Security

This repository contains sample code that demonstrates an AI quality gate for CI/CD pipelines, built on AWS Lambda Web Functions and Amazon Bedrock. It is for demonstration and education, and is not ready for production use.

## Reporting a vulnerability

If you discover a potential security issue in this project, notify AWS/Amazon Security through the [vulnerability reporting page](https://aws.amazon.com/security/vulnerability-reporting/). Do not create a public GitHub issue.

## Security posture

- **Authentication**: the Web Function endpoint uses `IamAuth`, so Lambda checks the Signature Version 4 (SigV4) signature before a request reaches the code. Its resource policy lets one pipeline role invoke one endpoint, and nothing else.
- **Least privilege**: the execution role can only call the configured model, retrieve from the configured knowledge base, and write its own logs.
- **Untrusted input and output**: the diff is treated as untrusted data in the prompt. Error events carry no AWS SDK error text, Amazon Resource Names (ARNs), or IDs. Model output is capped, and a truncated reply fails the review.
- **Guideline source access**: the knowledge base role has no permission policies of its own, so it has no access to any guideline source until you grant it. The test stack grants read access to `guidelines/` in its own bucket only.
- **Storage**: the test bucket blocks public access, disables ACLs, uses server-side encryption with Amazon S3 managed keys (SSE-S3), and requires TLS. Check that your own source is protected the same way.
- **Ingestion schedule**: in the test stack, the schedule can only start ingestion on the one knowledge base.
- **Pipeline credentials**: the GitLab job uses masked and hidden, one-hour credentials, added by hand (see [Pipeline credentials](README.md#pipeline-credentials)). No script writes credentials to disk.

## Before you use this sample in production

- **Anyone who can read the project's CI/CD variables or edit its pipeline can use the credentials until they expire.** Limit project access, and delete the variables after the test.
- **The pipeline role trusts one principal, `PipelineRoleTrustedPrincipalArn`.** Anyone who can act as that principal can mint credentials that call the gate, so choose a narrow one rather than a broad admin role.
- **Any principal in the account whose policy allows `lambda:InvokeWebFunctionEndpoint` on the endpoint can also call the gate.** Limit that permission.
- **The endpoint domain is reachable from the internet, and `IamAuth` decides who can call it.** To block public `ApplicationManaged` endpoints across an organization, use a service control policy (SCP) with the `lambda:Request/WebFunctionAuthType` condition key ([example](https://docs.aws.amazon.com/lambda/latest/dg/web-functions-endpoint-access-control.html#web-functions-endpoint-access-control-scp)).
- **`UNSIGNED-PAYLOAD` means the signature doesn't cover the request body,** so integrity in transit relies on TLS.
- **The local server from `npm start` has no authentication.** It binds to `127.0.0.1`. Don't expose it on a network.
- **Log changes to the guideline source** (for an Amazon S3 bucket, S3 server access logging or AWS CloudTrail data events), because whoever writes there changes the rules.
- **Consider AWS Key Management Service (AWS KMS) customer managed keys** for the buckets, the knowledge base (`ServerSideEncryptionConfiguration`, which replaces the knowledge base when changed), the log groups, and the Web Function (`KmsKeyArn`).
- **After the first deployment, you can narrow the knowledge base role's `aws:SourceArn` to the knowledge base ARN.**
- **`/guidelines/status` returns whether the set is ready and its source URIs, never guideline text.** `/report` only formats the findings the caller sends, and its verdict never decides a job.
- **The model can miss violations or report false ones.** Use the gate together with code review and static analysis.
- **The author of a change can influence its own review.** Text in the diff can steer the model to omit findings (prompt injection), and the sample job runs the branch's own `scripts/quality-gate.sh` and `.gitlab-ci.yml`, which the author can edit. Treat the gate as an aid to code review, not a control against a malicious contributor. For enforcement, run the job from a CI configuration that branches can't change (for example a GitLab pipeline execution policy, or a CI/CD configuration file in a separate protected project), require code owner approval, and consider an Amazon Bedrock Guardrails prompt attack filter on the diff.
