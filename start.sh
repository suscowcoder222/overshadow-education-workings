#!/bin/bash
# Start the Node server
node server.js &
NODE_PID=$!
echo "Node server started (PID: $NODE_PID)"

# Download ngrok
echo "Downloading ngrok..."
curl -sL "https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-linux-amd64.tgz" -o /tmp/ngrok.tgz
if [ -f /tmp/ngrok.tgz ]; then
  tar xzf /tmp/ngrok.tgz -C /tmp/ 2>/dev/null
  chmod +x /tmp/ngrok
  
  # Start ngrok
  echo "Starting ngrok tunnel..."
  /tmp/ngrok authtoken 3NwtjSkWdwWKcnfaWgE3lTY4MZ0_5BtRixUZXRexT5dMJNVMh > /dev/null 2>&1
  /tmp/ngrok http $PORT --log=stdout > /tmp/ngrok.log 2>&1 &
  
  # Wait for tunnel
  sleep 5
  URL=$(curl -s http://127.0.0.1:4040/api/tunnels 2>/dev/null | grep -o '"public_url":"[^"]*"' | head -1 | cut -d'"' -f4)
  if [ -n "$URL" ]; then
    echo "========================================"
    echo "NGROK_TUNNEL=$URL"
    echo "NGROK TUNNEL: $URL"
    echo "========================================"
    echo "$URL" > /app/ngrok-url.txt
  else
    echo "ngrok URL not found yet. Checking log..."
    cat /tmp/ngrok.log 2>/dev/null | tail -5
  fi
else
  echo "ngrok download failed"
fi

wait $NODE_PID
