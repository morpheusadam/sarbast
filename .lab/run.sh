# live
(cd server && cargo build -p sarbast-server 2>&1 | grep -E '^error|warning: unused' -A6 | head -30); export SARBAST_SERVER_BIN=$PWD/server/target/debug/sarbast-server
cd ui/apps/web; timeout 2400 pnpm exec playwright test --config playwright.sotun.config.ts shop-money.spec.ts shop-people.spec.ts  2>&1 | grep -vE '^\s*$|WebServer\]' | tail -45 | cut -c1-300
exit ${PIPESTATUS[0]}
