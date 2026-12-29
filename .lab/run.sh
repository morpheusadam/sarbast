# same shared memory as the Server workflow
for c in $(docker ps -q); do sudo nsenter -t $(docker inspect -f "{{.State.Pid}}" $c) -m mount -o remount,size=1G /dev/shm; docker exec $c df -h /dev/shm | tail -1; done
cd server
mkdir -p /tmp/lab
cargo fmt --check 2>&1 | grep -E "^Diff" | head -20
cargo fmt --check >/dev/null 2>&1 || { cargo fmt; git diff -- . > /tmp/lab/fmt.patch; }
cargo clippy --workspace --all-targets --keep-going -- -D warnings > /tmp/lab/clippy.log 2>&1; cl=$?
echo "clippy exit $cl"
grep -E -A8 "^(error|warning)(\[|:)" /tmp/lab/clippy.log | grep -vE "unused dependency|Cargo.toml" | cut -c1-160 | head -60
cargo run -q -p sarbast-server -- validate 2>&1 | tail -3
cargo test --workspace --no-fail-fast > /tmp/lab/all.log 2>&1; rc=$?
[ $cl = 0 ] || rc=1
grep -E -A4 "panicked at|^error(\[|:)" /tmp/lab/all.log | cut -c1-200 | head -150
grep -E "test result: FAILED" /tmp/lab/all.log | cut -c1-100
grep -E "^test result" /tmp/lab/all.log | awk '{p+=$4; f+=$6} END {print "passed",p,"failed",f}'
exit $rc
