#!/bin/sh
# Retired 2026-11-28: the deploy now renders db_connect.php from the org-level
# ONE_COM_DB_* secrets (see .github/workflows/deploy-php.yml). Not used anywhere —
# safe to delete this file and the deploy/ folder.
echo "render_db_connect.sh is retired — see deploy-php.yml" >&2
exit 1
