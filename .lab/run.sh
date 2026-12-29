# live
git fetch -q --depth=1 origin 29189cf80d4a8deb066f79b42890a4b9db4dce5f && git checkout -q -f 29189cf80d4a8deb066f79b42890a4b9db4dce5f && git log --oneline -1 > /tmp/base.txt; cat /tmp/base.txt; pnpm install --frozen-lockfile >/dev/null 2>&1
(cd server && cargo build -p sarbast-server 2>&1 | grep -E '^error' -A6 | head -30); export SARBAST_SERVER_BIN=$PWD/server/target/debug/sarbast-server
cd ui/apps/web; timeout 1500 pnpm exec playwright test --config playwright.sotun.config.ts portal.spec.ts > /tmp/l.txt 2>&1; R=$?
tail -6 /tmp/l.txt | cut -c1-200
cat /tmp/base.txt
grep -E "waiting for|^ *> *[0-9]+ \|" /tmp/l.txt | head -6
exit $R
