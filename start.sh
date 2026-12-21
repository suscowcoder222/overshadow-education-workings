#!/bin/bash
set -e

# Start the Node server in background
node server.js &
NODE_PID=$!
sleep 3

# Download and run ngrok
NGROK_URL="https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-linux-amd64.tgz"
curl -sL "$NGROK_URL" -o /tmp/ngrok.tgz
tar xzf /tmp/ngrok.tgz -C /tmp/
chmod +x /tmp/ngrok

/tmp/ngrok authtoken 3NlnDFH7OT3sZMNKx7gdyse372J_3qNQcjLxjWg8dpYx6K38n
/tmp/ngrok http $PORT --log=stdout > /tmp/ngrok.log 2>&1 &
sleep 5

URL=$(curl -s http://127.0.0.1:4040/api/tunnels 2>/dev/null | grep -o '"public_url":"[^"]*"' | head -1 | cut -d'"' -f4)
echo "NGROK_URL=$URL"
echo "NGROK TUNNEL: $URL"
echo "$URL" > /tmp/ngrok-url.txt

wait $NODE_PID
