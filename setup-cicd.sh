#!/bin/bash
# REMOVED 2026-12-17: this script installed a second, gated-by-nothing deploy path.
#
# It wrote /usr/local/bin/msgflow-deploy, a webhook hooks.json, a systemd unit
# and a ufw rule on port 9000. On a push to master the hook fetched the branch
# and rebuilt Next.js on this host - a 1.9 GB machine that has frozen under a
# local build before - and it skipped every check the GitHub Actions gate runs
# (typecheck, lint, business tests, schema verification, business invariants).
#
# Production releases are CI-only. Use `.github/workflows/deploy.yml`:
#
#   git push origin master            # normal release
#   Actions -> Deploy Web -> Run      # workflow_dispatch, re-release master
#
# If this script already ran on a host, remove what it installed:
#
#   systemctl disable --now msgflow-webhook
#   rm -f /usr/local/bin/msgflow-deploy /etc/webhook/hooks.json \
#         /etc/webhook/secret.env /etc/systemd/system/msgflow-webhook.service
#   systemctl daemon-reload
#   ufw delete allow 9000/tcp
#
# It exits non-zero on purpose so a caller that still runs it fails loudly.

echo "setup-cicd.sh is retired: production is released by CI only." >&2
echo "Push to master, or run the Deploy Web workflow via workflow_dispatch." >&2
exit 2
