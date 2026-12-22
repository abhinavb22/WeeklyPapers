# Temporary: repeats the reader test.
one() { xvfb-run -a timeout 90 node test/app.mjs reader dist/linux-unpacked/weekly-papers > /tmp/reader-$1.txt 2>&1 && echo "reader $1 passed, sign-in page first: $(grep -c PROBE /tmp/reader-$1.txt)" || { echo "reader $1 FAILED"; grep -v dbus /tmp/reader-$1.txt | tail -20; }; }
export -f one
seq 24 | xargs -P 2 -I{} bash -c "one {}"
