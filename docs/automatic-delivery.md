# From release approval to a verified deployment

[Русский](automatic-delivery.ru.md) · [Installation](../README.md) · [Runner setup](delivery/local.md) · [Recovery](operations.md)

**Automatic delivery starts disabled.** A project owner can authorize a fixed set of runners and a single website before R1. After that, personally approving a specification release also starts delivery. You can close the browser. Keep the studio, runners and deployment infrastructure running. MCP can prepare the release and read progress. It cannot sign or change delivery permissions.

For unattended operation, configure [background runners on Linux](delivery/services.md).

## Set up before the first release

1. [Start the studio](self-hosted.md), create a project, register the owner’s passkey and invite editors or viewers. Configure optional studio models under **Connections → Models**. Coding clients use their own accounts on their own machines. Their charges are independent of the studio’s model limits.
2. Under **Connections → Runners**, copy the project URL. On each trusted machine use the same [unpacked release](install.md#try-unattended-delivery-on-one-machine) or run `npm ci` in a matching source checkout. Pair each [runner](delivery/local.md#pair-a-machine) by checking its profile, fingerprint and code. Use separate accounts or machines for code generation and deployment.
3. Choose one target. For server-side actions with per-browser progress, set up the [application server](product-service.md). For a first trial use the [built-in website](self-hosted.md#optional-website-for-visitors) on a separate test hostname. For GitLab prepare the deployment project below. A green role shows local availability. GitLab evaluates write permission at deployment.
4. In **Automatic delivery → Set up delivery on release**, choose a builder, browser and destination. Add compatible backups and coding instructions if needed. Check the source scope, recipients, provider costs and the public address. Confirm as the owner. Existing releases stay untouched.
5. Write the specification in the UI or via MCP. Add 1–128 executable outcomes, such as the examples in **Forma Studio**. Review the candidate and address at approval. A change in delivery settings invalidates an outstanding signature request. Open **Implementation** to see the release, stage, missing roles, errors and observation time.

| Role | What to run | Authority |
| --- | --- | --- |
| Development | `pi` or `claude` with an authenticated client, optionally [selected Git files](repository.md) | Receives project data, optional source files and instructions. CLI tools are disabled. The `local` builder reproduces examples for rehearsal. |
| Browser tests | Build `npm run runner:browser` once and start `npm run runner -- browser "$PROJECT_URL" verifier` | Uses disposable Chromium in Docker with networking disabled. Checks the build and then the installed copy in separate assignments. |
| Application deployment | `devops` with a [private product socket](product-service.md) | Receives the checked application and expected outcomes. Keeps deployment access local. |
| Static deployment | Built-in product listener or `devops` with the configuration below | Publishes public assets only. A DevOps machine has its own GitLab credential and checks the target before each attempt. |

Optional `BAAG_RUNNER_INSTRUCTIONS` contains plain text for Pi or Claude Code, up to 2,000 characters. Set it before pairing. The owner and the coding provider can read it. A changed profile requires a new pairing. Never put secrets into instructions, examples, build inputs or public files. Use `BAAG_RUNNER_RESOURCES` to name exclusive shared resources. The operator must represent shared hardware consistently across projects.

## GitLab Pages

Use a dedicated, trusted deployment project for one BAAG project, with its own root website origin and no unrelated cookies, content or CI secrets. The website must serve the files directly without a path prefix, login, rewrites or redirects. Only use automatic publication for content you are prepared to make public without inspecting every generated file. Visitors can run generated JavaScript.

1. Install [gitlab-ci.yml](../examples/gitlab-pages/gitlab-ci.yml) as `.gitlab-ci.yml` and [publish.mjs](../examples/gitlab-pages/publish.mjs) at the root of the default branch. Set CI variable `BAAG_PROJECT` to the BAAG project ID in the studio URL. Configure a compatible runner and [GitLab Pages](https://docs.gitlab.com/user/project/pages/getting_started/pages_from_scratch/). Enable [protection against outdated deployments](https://docs.gitlab.com/ci/environments/deployment_safety/). Restrict CI edits and branch updates to trusted identities. The CI script writes the received files as data and does not run the product.
2. Use a short-lived [project access token](https://docs.gitlab.com/user/project/settings/project_access_tokens/) with the [`api` scope](https://docs.gitlab.com/security/tokens/access_token_scopes/) and the minimum role allowed to update that branch. This is broad project API access. Isolate the project and protect its credentials. Review [protected branch rules](https://docs.gitlab.com/user/project/repository/branches/protected/). Keep the token outside the checkout in a regular private file, mode `0600`. Mount it on the DevOps machine only. Never paste it into BAAG.
3. Set `PROJECT_URL` to the copied studio URL. Save the following as `$HOME/baag-deploy.json` with your own values. `project` is the numeric **GitLab** project ID. Use exact HTTPS origins with distinct hostnames and no trailing slash. Restrict changes to this file and its parent directory to the operator.

```json
{
  "target": {
    "host": "https://gitlab.example.org",
    "project": 123,
    "branch": "main",
    "origin": "https://lessons.example.net"
  },
  "tokenFile": "/srv/baag/gitlab.token"
}
```

```sh
export BAAG_DEPLOY_CONFIG="$HOME/baag-deploy.json"
npm run runner -- devops --check
npm run runner -- devops "$PROJECT_URL" pages
```

The local check validates configuration and token file access. It makes no remote request. Pair the DevOps runner and confirm the exact project, branch and website in the studio. The runner reads the key on every attempt. It sends [authentication](https://docs.gitlab.com/api/rest/authentication/) only to the configured API host, refuses redirects and keeps response bodies out of the studio.

## What happens after approval

The release and pending work are recorded atomically. A server loop recovers after restart, reviews the plan, dispatches area tasks, builds and runs both browser checks. Each development or test task has at most three starts. A missing role waits for an authorized machine. A business question or exhausted limit requires attention. A newer release supersedes pending work. Disabling automation stops future assignments. External requests already sent can finish. Published files remain online.

For GitLab, the runner reads `baag-release.json` via the [Repository Files API](https://docs.gitlab.com/api/repository_files/). It creates or updates that file using the prior commit ID on updates. Matching bytes skip the write. A foreign project or conflicting same or newer release blocks replacement. After CI, the runner reads `/baag-version.json` and every published file from the website without the GitLab key. Only matching bytes count as observed. The built-in listener performs its own readback.

| Symptom | Recovery |
| --- | --- |
| 401, 403 or rejected write | Rotate the local token or correct the project, role and branch permissions. Keep existing security controls. |
| Missing runner | Restart the approved machine or confirm **Replace runner** for an eligible machine with the same scope. Resolve quarantine first. |
| Lost reply or website still stale | Inspect CI, DNS and the website. A retry reads the remote file before any write. For a failed CI job retry that job in GitLab. |
| Installation failed | Check the browser and recovery history. The previous website stays public. Choose **Retry this step** for the same build. |

The scheduler retries GitLab authentication failures, 403, transient transport errors and missing website confirmation after one minute and then five minutes. After that the owner can retry the step. A deployment retry leaves completed development tasks intact. GitLab evidence expires after 24 hours. Built-in observations expire after 90 seconds. Historical observations are timestamped. Check visitor access independently.

The built-in website and GitLab paths deliver static web artifacts. Rolling back an external Pages site, managing application servers, merging product source, database changes, ongoing monitoring and business side effects remain operator responsibilities. Browser examples cover declared outcomes only. For independent checks run `npm test`, `npm run test:browser`, `npm run test:hosts` and `npm run test:self-hosted`. The GitLab test exercises a local API substitute and the real packaging script. Test a disposable project on your GitLab instance before relying on it.
