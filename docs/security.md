---
title: Security
description: What to expect from Powertools for AWS Lambda (TypeScript) in terms of security, and how to verify a release
---

<!-- markdownlint-disable MD041 MD043 -->

[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/8365/badge)](https://www.bestpractices.dev/projects/8365){target="_blank" rel="nofollow"}
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/aws-powertools/powertools-lambda-typescript/badge)](https://scorecard.dev/viewer/?uri=github.com/aws-powertools/powertools-lambda-typescript){target="_blank" rel="nofollow"}

## Overview

Powertools for AWS Lambda (TypeScript) is a library that runs inside your Lambda function, in the same process as your handler. To report a potential vulnerability, follow [SECURITY.md](https://github.com/aws-powertools/powertools-lambda-typescript/blob/main/SECURITY.md){target="_blank"} and don't open a public issue.

## What you can expect

* Powertools uses the credentials of your function's execution role and never creates or assumes another identity. Each feature page lists the IAM permissions its utility needs.
* Utilities that work with AWS services call them through the AWS SDK, which authenticates each call and verifies TLS certificates. Logger and Metrics only write to stdout.
* The only data Powertools adds about itself is a marker in the user agent of AWS SDK calls, with the library version, the runtime, and the feature that made the call. There is no other telemetry.
* Data stays where you send it. Logs, metrics, and traces contain what you put in them, and Idempotency stores the responses of your function in the persistence layer you configure.
* Powertools doesn't authenticate or authorize requests, redact logs, or decide which input is acceptable. Event Handler, Parser, and Validation give you the tools to do it, but only check what you tell them to.

You are responsible for the IAM policy of your function, for how you configure and encrypt the resources you point the utilities at, for what you log and trace, and for keeping your dependencies up to date. See our [versioning policy](./versioning.md).

## Verifying releases

We publish every package from GitHub Actions with [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers){target="_blank" rel="nofollow"}.
npm attaches a [SLSA provenance](https://slsa.dev/spec/v1.0/about){target="_blank" rel="nofollow"} attestation to each version, which records the repository, workflow, and commit that built it. To verify the signatures and attestations of every package in your project, run:

```bash
npm audit signatures
```

npm verifies provenance with Sigstore, so there's no key for you to download. Our Git tags aren't signed, so use the provenance on npm instead of a tag as proof of origin.

We publish Lambda layers only from the AWS accounts listed on the [Lambda layers](./getting-started/lambda-layers.md) page. Check the account ID in a layer ARN against that page before you use it.

## Assurance case

### Threat model

We protect the data that passes through your function, the credentials of your execution role, and the integrity of the packages and layers we publish. The main threats are:

* An event payload crafted to make a utility leak data, corrupt state across invocations, or exhaust memory.
* A utility that fails open, for example by running your function again when the idempotency store is unreachable.
* A compromised dependency, a malicious contribution, or a stolen credential that gets code into a release.

Your handler code, your IAM policies, and the security of AWS services themselves are outside this model.

### Trust boundaries

* **Event payloads** are untrusted. Every utility that reads them, such as Event Handler, Parser, JMESPath, or Kafka, treats them as data.
* **Configuration and environment variables** are trusted, because you set them.
* **AWS service responses** are trusted, because the AWS SDK authenticates them over TLS.
* **Dependencies and contributions** reach a release only through the checks and approvals described below.

### Secure design principles

* **Least privilege.** Every workflow starts with read-only or no permissions and widens them per job. Deployments and npm publishing use OIDC, so there are no long-lived AWS keys or npm tokens.
* **Small dependency footprint.** Most packages have no runtime dependencies outside AWS. Large libraries, such as AWS SDK clients, are optional peer dependencies that you install only when you use them.
* **Fail-safe defaults.** When a utility can't keep its guarantee, it throws instead of continuing. For example, Idempotency throws when it can't reach its store, and Event Handler returns a generic `500` without a stack trace unless you set `POWERTOOLS_DEV`.
* **Separation of privilege.** Every change to `main` needs a reviewed pull request that passes the required checks, and only repository admins can make a release.

### Common weaknesses countered

* Every pull request runs CodeQL, dependency review, linting with Biome, and unit tests that must cover 100% of the source code. Dependabot keeps dependencies current, and we pin every third-party GitHub Action to a commit SHA.
* We guard against prototype pollution wherever a utility writes keys that come from event data, and unit tests cover each guard.
* No regular expression is built from event data, and decompressing event data has a size limit, which `POWERTOOLS_MAX_DECOMPRESSED_SIZE` controls.
* The library parses data only with `JSON.parse` and the deserializers you choose, and never uses `eval` or `new Function`.
