# Prepare the Docket marketplace submissions

Use the hook-free public build for both directories. Keep optional desktop hooks out of these
submissions. The maintained package includes portable manifests, both host adapters, nine skills,
and all referenced resources. Publisher, support, legal, listing and review-case fields live in the
manifests; edit those sources rather than maintain a second copy here.

## Release artifacts

Build from the plugin root with `python3 scripts/build_release.py --target public --output NEW_PATH`.
Archive the contents of that output, including hidden compatibility manifests, at the ZIP root.
Record the source revision, version, ZIP checksum and file inventory in the private release record.
Keep credentials, account identifiers, host traces and staging configuration outside the archive.

Install from maintained Git source in a fresh host scope before review. Verify all nine skills and
resources, the native OAuth flow, task reads, authorized updates with saved-content readback,
explicit opt-outs, unavailable access, denied writes, update and removal. Preserve other installed
plugins and standalone connections. Use isolated staging for acceptance; do not write test work to
production. A staging endpoint adaptation must be explicit in the evidence and absent from the
production release archive.

## OpenAI draft

Use the [official submission portal](https://platform.openai.com/plugins) and select the intended
Studio organization and verified developer identity. Upload the complete ZIP with its MCP server.
Resolve package findings, connect the server through OAuth, complete the portal's domain challenge,
and inspect the tool scan. The challenge must belong to this draft; preserve existing challenges.

The package supplies five positive and three negative cases. Run them using the actual reviewer
account, then supply an accessible walkthrough recording. Enter reviewer credentials and sign-in
instructions only in the secure Review details form. Record draft links and outstanding findings
privately. Leave legal attestations, Submit for review and publication for the owner.

The production endpoint in the release and the reviewer account must work together. Staging account
credentials cannot authenticate to production. Confirm the portal's supported review-environment
arrangement before substituting an endpoint. Do not call a draft submission-ready while reviewer
access, recording, domain verification or required scans remain incomplete.

## Anthropic draft

Use the [directory submission portal](https://claude.ai/directory/manage/new), select a plugin bundle,
and provide its maintained GitHub source with the plugin subdirectory and intended revision where
the form supports them. Use the packaged Anthropic manifest for listing fields and validate with a
compatible Claude Code version. Keep the source install distinct from a live directory listing.

Complete the portal's actual requested authentication, publisher and review fields from the same
verified release record. Record draft links and validation findings privately. Leave final policy
attestations, submission and publication for the owner. A successful local validator does not replace
portal validation or directory approval.

## Reviewer access

Use the [reviewer access standard](reviewer-access.md) when preparing the
review account. Load this release guidance only when preparing reviewer access, not during ordinary work.

Sources: [OpenAI submission requirements](https://developers.openai.com/plugins/deploy/submission),
[OpenAI packaging](https://developers.openai.com/plugins/build/plugins),
[Anthropic directory submission](https://claude.com/resources/articles/build-plugins-for-claude).
