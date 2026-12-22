#!/usr/bin/env bash
# Runs a command and, if it fails, shows the end of its output on the run's summary page.
# Download messages are left out, and GitHub shows at most 4,096 characters.
set -o pipefail
title="$1"; shift
"$@" 2>&1 | tee /tmp/report.log
code=$?
if [ $code -ne 0 ]; then
  text=$(grep -vE '\.\. ok$|^ok ' /tmp/report.log | tail -c 6000 | sed 's/%/%25/g' | sed ':a;N;$!ba;s/\r//g;s/\n/%0A/g')
  echo "::error title=$title::$text"
fi
exit $code
