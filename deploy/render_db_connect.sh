#!/bin/sh
# Runs ON the one.com server during deploy (uploaded by deploy-php.yml).
# Builds $LIVE_DIR/db_connect.php from the uploaded template (~/cellar-db_connect.tpl)
# by copying the DB_NAME / DB_USER / DB_PASS define() lines verbatim from di's live
# db_connect.php. Credentials never leave the server and live in no secret or repo.
# On any problem the existing live db_connect.php is left untouched.
set -e
SRC="$LIVE_DIR/../di/db_connect.php"
TPL="$HOME/cellar-db_connect.tpl"
OUT="$LIVE_DIR/db_connect.php"
trap 'rm -f "$OUT.tmp"' EXIT
[ -r "$SRC" ] || { echo "cannot read $SRC" >&2; exit 1; }
[ -r "$TPL" ] || { echo "template $TPL missing" >&2; exit 1; }
awk 'FNR==NR {
       if ($0 ~ /^[[:space:]]*define\([[:space:]]*.DB_(NAME|USER|PASS)./) {
         match($0, /DB_(NAME|USER|PASS)/); d[substr($0, RSTART, RLENGTH)] = $0 }
       next }
     /%%DB_(NAME|USER|PASS)%%/ {
       match($0, /DB_(NAME|USER|PASS)/); k = substr($0, RSTART, RLENGTH)
       if (!(k in d)) { print "missing " k " in di/db_connect.php" > "/dev/stderr"; exit 1 }
       print d[k]; next }
     { print }' "$SRC" "$TPL" > "$OUT.tmp"
if grep -q '%%' "$OUT.tmp"; then echo "placeholders left after render" >&2; exit 1; fi
mv "$OUT.tmp" "$OUT"
rm -f "$TPL"
echo "db_connect.php rendered from di's live config"
