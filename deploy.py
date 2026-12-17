#!/usr/bin/env python3
"""REMOVED 2026-12-17: manual production deploys are disabled.

This script used to upload files over SFTP and call `docker compose build/up`
on the production host. That path built Next.js on the 1.9 GB server and, on
2026-12-17, started the Web container with a blank DATABASE_URL (see
PROJECT_TODO item 47). Production is released by CI only.

To release: push the reviewed commit to `master`. The GitHub Actions workflow
`.github/workflows/deploy.yml` runs the gate (typecheck, lint, business tests,
schema verification), builds the image on the runner, ships it, migrates and
verifies the live site. For an urgent re-release of the current `master`, use
the same workflow's `workflow_dispatch` trigger in the Actions tab.

This stub is intentional and permanent: it does not read SSH credentials, it
does not touch the host, and it always exits non-zero so a caller that still
invokes it fails loudly instead of quietly shipping a half-built release.
Query the real deployment state with:

    git ls-remote origin master
    curl -s https://www.msgflow.vip/api/health
"""

import sys

MESSAGE = (
    "Manual deployment is disabled for this project.\n"
    "Production is released by CI only: push to `master`, or run the "
    "`Deploy Web` workflow via workflow_dispatch.\n"
    "See docs/DEBIAN_DEPLOY.md section 'Deploy updates later'."
)

if __name__ == "__main__":
    sys.stderr.write(MESSAGE + "\n")
    raise SystemExit(2)
