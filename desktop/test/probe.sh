# Temporary, see probe.cjs. Repeats each way, four at a time, then the real test.
one() {
  xvfb-run -a timeout 30 npx electron test/probe.cjs $1 > /tmp/probe-$1-$2.txt 2>&1; code=$?
  grep -q SURVIVED /tmp/probe-$1-$2.txt || { echo "--- $1 #$2 ended with $code"; grep "^$1:" /tmp/probe-$1-$2.txt; }
}
export -f one
for way in app once leak open once,open attached; do
  seq 16 | xargs -P 4 -I{} bash -c "one $way {}"
  echo "=== $way survived $(grep -l SURVIVED /tmp/probe-$way-*.txt | wc -l) of 16"
done
ulimit -c unlimited
for i in $(seq 8); do
  ELECTRON_ENABLE_STACK_DUMPING=1 timeout 60 xvfb-run -a node test/app.mjs reader dist/linux-unpacked/weekly-papers > /tmp/reader-$i.txt 2>&1 && echo "reader $i passed" || { echo "reader $i FAILED"; grep -v dbus /tmp/reader-$i.txt | tail -40; }
done
