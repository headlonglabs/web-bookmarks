#!/bin/bash
# Forced-command target for the home health check. Port 8792 stays loopback-only.
set -euo pipefail
exec curl -fsS --max-time 10 http://127.0.0.1:8792/healthz
