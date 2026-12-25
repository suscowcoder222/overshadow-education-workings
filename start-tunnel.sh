#!/usr/bin/env bash
# cloudflared can't run from bash directly, use cmd
/c/Users/kowen/cloudflared/cloudflared.exe tunnel --url http://localhost:3000 --metrics localhost:20246