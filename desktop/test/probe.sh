# Temporary, see probe.cjs.
for way in app open attached attached,open later server server,open prevent prevent,open; do
  ELECTRON_ENABLE_LOGGING=1 ELECTRON_ENABLE_STACK_DUMPING=1 timeout 30 npx electron test/probe.cjs $way > /tmp/probe-$way.txt 2>&1
  echo "=== $way ended with $?"; grep -E "^$way:|signal|FATAL|CHECK|#[0-9]" /tmp/probe-$way.txt | head -40
done
