---
name: triage-issue
description: Triages GitHub issues in this repo by checking every claim against `main`, then setting the type, labels, and assignee and posting a comment, or bringing the open decisions to a maintainer. Use when asked to triage an issue.
---

# Triage an issue

Triage turns a report into a decision: confirmed or not, how bad, who fixes it, and how. `MAINTAINERS.md` is the source of truth for labels and policy: read its "Labels" and "Triaging issues and pull requests" sections before the first triage of a session. This skill covers the legwork, when to act on your own, and what to post.

## Steps

### 1. Read everything attached to the issue

Read the issue, its comments, and its timeline of events, then the PRs that mention it. Look for related issues and PRs: a duplicate, a merged PR that already fixed it, or open PRs that change the same code. Done when you know who reported it, who offered to work on it and when, and every linked PR.

### 2. Check every claim against `main`

A report is a set of claims: the behavior, its cause, the affected versions, the proposed fix, and any list or number it gives. Confirm, correct, or mark each one as untested. The headline bug is only one claim.

- When a local checkout is available, reproduce in a worktree from `origin/main`, apart from the maintainer's working tree. Build the package and its workspace dependencies and run the reporter's snippet against the build. Without one, check the claims by reading the code on `main`, and mark the runtime claims as untested.
- For a regression, compare with the last good version published on npm, and find the PR that introduced the change from the history of the affected code.
- For behavior that comes from a dependency (undici, the AWS SDK, Zod, ICU), read the dependency's source at the version that ships, or probe it directly.
- Look past the report: the same cause often breaks a neighboring case the reporter didn't hit.
- Vitest mocks `console`, so probes run under Vitest write their output to a file.

Done when every claim has evidence you can quote: a command's output, a timing, or a file and line.

### 3. Compare with Powertools for Python

Optional, when a checkout of `aws-powertools/powertools-lambda-python` is available and the utility exists there. Read the same code on its `develop` branch. Note whether Python has the bug, how it fixed it, and whether the fix opted users in or changed the default.

### 4. Assess

- Whether it's a bug, as defined in `MAINTAINERS.md` "What counts as a bug".
- Severity: what breaks, for whom, and how often. A crash, data loss, or a function timeout ranks high even when the trigger is narrow.
- A regression in the latest release makes the case for a patch release.
- Open PRs that touch the same function will conflict.

### 5. Decide who decides

Go ahead on your own when you're confident of the whole outcome: every claim has evidence, the type, labels, and assignee follow from the reference below, and the direction is the obvious fix.

Bring the issue to a maintainer when any part needs their judgement:

- the fix changes behavior users rely on, adds public API, or diverges from Python;
- you'd close the issue as not planned;
- the evidence is incomplete, or two directions are both reasonable;
- the report could be a security vulnerability; keep the details out of public comments.

Lay out the evidence, the options with the cost of each, and your recommendation, and wait for the answer. Settle what you can on your own and bring only the open part.

### 6. Apply and comment

Set the labels and assignee, and the type if the issue doesn't have one yet, then post the comment. Then report back what you found and what you changed. A high-severity bug or a regression goes at the top of the report, so the maintainer can weigh a patch release.

## Reference

### Type and labels

Issues opened from a template already carry its type. When an issue has no type, set it to the `type:` of the matching template in `.github/ISSUE_TEMPLATE/` (`Bug`, `Feature`, `Maintenance`, `Docs`); labels never carry the type. Match the title to the template's prefix, such as `Bug:`.
Remove `triage`, and use the area and issue lifecycle labels listed in `MAINTAINERS.md`, checking that the label exists in the repo. Add `help-wanted` when the scope is settled and nobody has offered to do the work.

### Assignee

Assign the contributor who will write the fix. The reporter comes first, as `MAINTAINERS.md` says. When several people offer, prefer the reporter, then the first to offer.
Thank the others and point them to the open [`help-wanted`](https://github.com/aws-powertools/powertools-lambda-typescript/issues?q=is%3Aissue%20is%3Aopen%20label%3Ahelp-wanted) issues. Assign a maintainer only when a maintainer asks.

### The comment

One short paragraph:

1. What you reproduced, with the evidence: numbers, outputs, versions.
2. Corrections to the report, each with its source.
3. The direction: the approach to take, and what the PR must cover.
4. The next step: "Go ahead with the PR", "I'll review #N", or the question the reporter needs to answer.

Keep it to what's public: the repo, the docs, and the release notes. The maintainers' internal plans stay out until they're announced.

### Duplicates and fixed issues

Close an issue that repeats another with GitHub's native duplicate close reason, pointing at the original, so GitHub links the two. Close one that a merged PR already fixed as completed, with a link to the PR and the release that ships it.

### Problems found while triaging

A separate bug found during triage gets its own issue, through the `create-issue` skill. Run the snippet you put in it before filing.
