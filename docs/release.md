# Release guide

The public repository is [barnolacesc/jellychat-calls](https://github.com/barnolacesc/jellychat-calls). Publishing requires maintainer approval and the setup below. Catalog updates use separate [stable](../catalog/stable/manifest.json) and [preview](../catalog/preview/manifest.json) manifests.

Each experimental release requires explicit maintainer authorization. Describe its two-home pilot status and physical Safari TURN TLS coverage in the release notes. The pilot and review of the [outstanding runtime security risks](runtime-image-security.md) remain gates for a stable release.

## Version and changelog

Release Please opens Conventional Commit version PRs. It updates `.release-please-manifest.json`, `packaging/version.json`, and `packaging/CHANGELOG.md`. The two SemVer values must match. A reviewed squash commit can use a `Release-As: 0.1.0-rc.1` footer to select a preview version. Review the generated version and add the maintainer's release notes and test limitations to its changelog entry. Approve Actions runs on automation-created PRs when GitHub requests it. The owner authorizes each squash merge after all required checks pass.

CI verifies that committed .NET metadata is internally consistent and that any version delta moves forward. It derives the final four-part version in its workspace and verifies all generated metadata. For example, `calls-v0.1.0-rc.1` maps to `0.1.0.4001` in the preview catalog, then `calls-v0.1.0` maps to `0.1.0.10000` in the stable catalog.

## Build and publish

1. Set up the repository as described in [GitHub setup](github-setup.md). Protect `main` and `calls-v*` tags, enable GitHub Immutable releases, and restrict the `calls-release-please`, `calls-build`, and `calls-release` environments to protected `main` with required reviewers. An administrator creates each release tag on the exact reviewed build commit. The release workflow verifies that commit against the tag.
2. Add `CALLS_IMMUTABILITY_READ_TOKEN` to the protected `calls-release` environment. Use a repository-scoped token with **Administration: read**. Its only use is the read-only GitHub API check that Immutable releases are enabled. The publish step uses the workflow token.
3. Enable `CALLS_RELEASE_ENABLED` to allow the Release Please and manual build jobs. Run the release workflow from protected `main` with publication disabled to review the ZIP, corresponding source, SHA-256, and catalog MD5. The workflow uses the merged version and changelog from the selected commit. The read-only verification job downloads the build artifact and checks both SHA-256 job outputs before the workflow requests publication approval.
4. After publication approval, enable `CALLS_PUBLISH_ENABLED`, dispatch with **Publish release** checked, and have the owner explicitly approve the `calls-release` deployment in GitHub Actions. The workflow checks the peeled tag against the build commit, uploads only to a new draft, checks each uploaded digest, then checks GitHub’s immutability confirmation. Preview releases leave GitHub’s latest-stable selection intact.
5. If approved, enable `CALLS_CATALOG_PR_ENABLED` and select **Update catalog** in the same dispatch. Merge the catalog PR after checks pass. Confirm the catalog URL, asset digest, compatible Jellyfin version, and corresponding-source download.

If an upload fails before publication, inspect the unpublished draft, delete it manually if safe, and retry from the same commit. If a fix requires rebuilding from a later commit and the old version already has a protected tag, use Release Please to increment the version and tag the new build commit. Leave the earlier protected tag at its original commit, including when publication failed before creating a release.

See [local packaging commands](../packaging/README.md), the [publication checklist](phase5-publication-checklist.md), and the [runtime image review](runtime-image-security.md).
