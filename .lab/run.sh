cd server; cargo test -p sarbast-excel -p sarbast-setup  2>&1 | grep -vE 'Compiling|^$|Download|\.\.\. ok|Running|running 0|0 passed|Updating|Locking' | tail -70 | cut -c1-600
exit ${PIPESTATUS[0]}
