# Releasing

This guide is for maintainers. It covers releasing the official SDKs and the server.

## Overview

Each SDK is released independently by pushing a tag. Its release workflow then:

1. Checks that the tag version matches the version in the SDK's manifest. A mismatch fails the run before anything is published.
2. Runs that SDK's tests and lint.
3. Publishes to the registry using OIDC trusted publishing, so no registry tokens are stored in the repository or in GitHub secrets. The Go module has no registry; its workflow warms `proxy.golang.org` instead.
4. Creates a GitHub release that links to the SDK's `CHANGELOG.md` at that tag. If the release already exists, the step does nothing.

| SDK | Tag pattern | Workflow | Registry / package | GitHub environment |
|---|---|---|---|---|
| TypeScript / JavaScript (`sdk/`) | `sdk-js/vX.Y.Z` | `release-npm.yml` | npm: `unsent-sdk` | `npm` |
| Python (`sdk-python/`) | `sdk-python/vX.Y.Z` | `release-pypi.yml` | PyPI: `unsent-sdk` | `pypi` |
| Ruby (`sdk-ruby/`) | `sdk-ruby/vX.Y.Z` | `release-rubygems.yml` | RubyGems: `unsent-sdk` | `rubygems` |
| Rust (`sdk-rust/`) | `sdk-rust/vX.Y.Z` | `release-crates.yml` | crates.io: `unsent-sdk` | `crates-io` |
| Go (`sdk-go/`) | `sdk-go/vX.Y.Z` | `release-go.yml` | `proxy.golang.org` (no account) | none |

The tag prefix for npm is `sdk-js/`, not `sdk-npm/`. The Go tag keeps the `sdk-go/` prefix because the module lives in a subdirectory (`sdk-go/go.mod`), so the tag must be `sdk-go/vX.Y.Z` for the proxy to resolve version `vX.Y.Z`.

Server releases use plain tags such as `vX.Y.Z`. No workflow runs for them. See [Server release](#server-release-and-the-installer).

## One-time setup

Repository: owner `Rishi-Bhati`, repo `unsent`.

### 1. GitHub environments

In **Settings → Environments**, create four environments with these exact names: `npm`, `pypi`, `rubygems`, `crates-io`. Each workflow's `environment:` value must match its environment name exactly. Add **Required reviewers** to each one (recommended), so a publish waits for approval.

### 2. Trusted publishers

Configure one trusted publisher per registry with these values. The owner, repo, workflow file and environment must all match.

| Registry | Workflow file | Environment | Package |
|---|---|---|---|
| npm | `release-npm.yml` | `npm` | `unsent-sdk` |
| PyPI | `release-pypi.yml` | `pypi` | `unsent-sdk` |
| RubyGems | `release-rubygems.yml` | `rubygems` | `unsent-sdk` |
| crates.io | `release-crates.yml` | `crates-io` | `unsent-sdk` |

npm and crates.io only let you add a trusted publisher to a package that already exists. So the first 1.0.0 of those two must be published once by hand. The steps are in [First release of npm and crates.io](#first-release-of-npm-and-cratesio). PyPI and RubyGems support a **pending** trusted publisher for a name that is not yet taken, so their first release can go through CI.

#### PyPI

In your PyPI account's publishing settings, add a pending publisher for project `unsent-sdk` with the values above. Then push the first tag (see the [checklist](#per-release-checklist)).

#### RubyGems

The gemspec sets `rubygems_mfa_required`, so the account that pushes the gem must have MFA enabled. In your RubyGems account, add a pending trusted publisher for gem `unsent-sdk` with the values above. Then push the first tag.

#### Go

There is nothing to configure. `proxy.golang.org` fetches the module from the tag. Do not move or delete a Go tag after it has been released. The proxy caches each version permanently.

### First release of npm and crates.io

Do this once for each registry, for version 1.0.0.

1. Make sure `main` is at the commit to release, CI is green on it, and the manifests say `1.0.0`.
2. Create the tag locally. Do not push it yet:
   ```bash
   git switch main && git pull --ff-only
   git tag sdk-js/v1.0.0            # or sdk-rust/v1.0.0
   ```
3. Check out the tag in a separate worktree, so the publish runs from a clean copy:
   ```bash
   git worktree add ../unsent-npm-1.0.0 sdk-js/v1.0.0
   cd ../unsent-npm-1.0.0/sdk
   npm ci
   npm login                        # account with 2FA enabled
   npm publish --access public      # runs `npm run check` first (prepublishOnly); asks for the one-time password
   ```
   For crates.io, from `sdk-rust/` in the worktree:
   ```bash
   cargo login                      # token from crates.io account settings
   cargo publish
   ```
   Revoke the crates.io token afterwards.
4. In npmjs.com (or crates.io), open the `unsent-sdk` package, add the trusted publisher from the table above, and save.
5. Remove the worktree (`git worktree remove ../unsent-npm-1.0.0`), then push the tag: `git push origin sdk-js/v1.0.0`.

The pushed tag starts the release workflow. For npm, the publish step sees that this version is already on the registry, skips the upload and lets the workflow create the GitHub release. For crates.io the publish job fails with "version already exists", which is expected for this one release; create the GitHub release yourself:

```bash
gh release create sdk-rust/v1.0.0 --title "unsent-sdk 1.0.0 (crates.io)" \
  --notes "See [sdk-rust/CHANGELOG.md](https://github.com/Rishi-Bhati/unsent/blob/sdk-rust/v1.0.0/sdk-rust/CHANGELOG.md) for the full changelog."
```

From the next release on, CI publishes every version.

## Per-release checklist

Use the same steps for every SDK. Replace `X.Y.Z` with the new version (semver), and the tag with the one for that SDK.

1. **Bump the version** in the SDK's manifest:

   | SDK | File | Change |
   |---|---|---|
   | JavaScript | `sdk/package.json` and `sdk/package-lock.json` | Run `npm version X.Y.Z --no-git-tag-version` in `sdk/`. This updates both files. |
   | Python | `sdk-python/src/unsent/_version.py` | `__version__ = "X.Y.Z"` |
   | Ruby | `sdk-ruby/lib/unsent/version.rb` | `VERSION = 'X.Y.Z'` |
   | Rust | `sdk-rust/Cargo.toml` and `sdk-rust/Cargo.lock` | Set `version = "X.Y.Z"` in `Cargo.toml`, then run `cargo check` in `sdk-rust/` to update `Cargo.lock`. |
   | Go | `sdk-go/version.go` | `const Version = "X.Y.Z"` (this is also the `User-Agent` string) |

   The lockfiles also carry the version. Update them too, or `npm ci` and `cargo` will show a diff after the release.

2. **Update the changelog** for that SDK: `sdk/CHANGELOG.md`, `sdk-python/CHANGELOG.md`, `sdk-ruby/CHANGELOG.md`, `sdk-rust/CHANGELOG.md` or `sdk-go/CHANGELOG.md`. The GitHub release links to this file at the tag.

3. **Merge to `main`.** Wait for the CI run on `main` to pass. CI runs for the SDK paths on push to `main`.

4. **Tag the merged commit and push the tag:**
   ```bash
   git switch main && git pull --ff-only
   git tag sdk-xxx/vX.Y.Z           # e.g. sdk-python/v1.0.1
   git push origin sdk-xxx/vX.Y.Z
   ```
   The tag must point at the commit that contains the new version. Pushing a tag for a different SDK or a different version starts that workflow, which will fail the verify step if the version does not match.

5. **Approve and watch.** If the environment has required reviewers, approve the `publish` job under **Actions**. When the run finishes, confirm the new version on the registry and that the GitHub release exists.

## If a release fails

Registries do not accept the same version twice. Once a version has been published, that number is used up, even if it is later yanked, deleted or unpublished. In that case, bump the patch version (`1.0.0` → `1.0.1`) and release again.

Find where the run stopped, then pick the matching action:

- **Failed in `verify`** (tag and manifest mismatch). Nothing was published. If the tag was wrong, delete it locally and on the remote, then tag the correct commit:
  ```bash
  git tag -d sdk-python/v1.0.1
  git push origin :refs/tags/sdk-python/v1.0.1
  ```
- **Failed in `test`**. Nothing was published. Fix the problem on `main`. If the fix changes code, bump the patch version and use a new tag. If the failure was external (a runner outage, an expired approval), re-run the failed jobs.
- **Failed in `publish`, before the registry accepted the version**. Nothing was published. Fix the cause (for example a missing trusted publisher or a missing MFA setting). If the tag's commit does not need to change, re-run the failed jobs. Otherwise bump the patch version.
- **Published, but the GitHub release step failed.** Do not release again. Create the release by hand with `gh release create`, as in the first-release example above.
- **Go: the proxy step failed after 5 attempts.** The proxy can take longer to index a new tag. Wait a few minutes, then run `GOPROXY=https://proxy.golang.org go list -m github.com/Rishi-Bhati/unsent/sdk-go@vX.Y.Z` yourself. If it still fails, check that the tag points at the commit with the right `sdk-go/version.go` and `sdk-go/go.mod`. If the proxy has cached a bad version, it cannot be replaced, so bump the patch version.

Never delete and re-push a tag for a version that was published. The registry will reject the version anyway, and for Go the proxy keeps the original.

## Server release and the installer

The installer (`install.sh`) clones the repository at `main` unless told otherwise. Pin it to a release tag for production installs:

```bash
curl -fsSL https://raw.githubusercontent.com/Rishi-Bhati/unsent/vX.Y.Z/install.sh | bash -s -- --ref vX.Y.Z
```

The `--ref` flag exists since `v2.0.0`. The scripts of `v1.2.1` and older do not know it: to install one of those, take the script from `main` and pass `--ref vX.Y.Z` to clone the tag.

To cut the first server release with the installer changes:

1. Existing server tags are `v1.1.0`, `v1.2.0` and `v1.2.1`. The next one is `v2.0.0`: a major version, because some working setups need a change (see its Upgrade notes in `CHANGELOG.md`). Its version numbers and CHANGELOG entry are already in place, so for this release only check the date in step 2.
2. In `CHANGELOG.md`, rename `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and add a new empty `## [Unreleased]` above it. Set the same version in the root `package.json`, in `package-lock.json` (two places) and in `src/version.ts`, which `GET /api/health` reports. `test/server/smoke.test.mjs` checks that the last one matches `package.json`.
3. Merge to `main` and wait for CI to pass.
4. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`. No SDK workflow runs for this tag.
5. Tell users to install and upgrade with `--ref vX.Y.Z`, and to read the Upgrade notes in the CHANGELOG entry before deploying. The notes cover the required `ENCRYPTION_KEY`, migration `0006_rate_limits.sql`, the CORS change and the `from_email` routing change.
