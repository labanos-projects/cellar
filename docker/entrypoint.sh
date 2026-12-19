#!/bin/sh
# Fill the %%PLACEHOLDER%% config files from the environment, like the one.com deploy does at upload time:
# DB_HOST/DB_NAME/DB_USER/DB_PASS, GEMINI_API_KEY, SMTP_*, MAIL_FROM, APP_URL. Missing values stay empty
# (scan/mail then answer "not set up", exactly as on one.com).
set -e
php /usr/local/lib/cellar-render-config.php
mkdir -p /var/www/html/cellar/uploads/labels 2>/dev/null || true
exec docker-php-entrypoint "$@"
