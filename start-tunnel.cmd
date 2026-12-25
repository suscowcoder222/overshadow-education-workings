@echo off
start /B "" "C:\Users\kowen\cloudflared\cloudflared.exe" tunnel --url http://localhost:3000 > C:\Users\kowen\ow-repo\tunnel.log 2>&1
echo Tunnel started in background