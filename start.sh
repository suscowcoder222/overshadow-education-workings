#!/bin/bash
node server.js &
NODE_PID=$!
sleep 3
npx ngrok authtoken 3NlnDFH7OT3sZMNKx7gdyse372J_3qNQcjLxjWg8dpYx6K38n
npx ngrok http $PORT --log=stdout > /tmp/ngrok.log 2>&1 &
sleep 5
URL=$(curl -s http://127.0.0.1:4040/api/tunnels 2>/dev/null | grep -o '"public_url":"[^"]*"' | head -1 | cut -d'"' -f4)
echo "NGROK_URL=$URL" > /tmp/ngrok-url.txt
echo "NGROK TUNNEL: $URL"
wait $NODE_PID
