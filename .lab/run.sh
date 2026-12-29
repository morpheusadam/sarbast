# firefox
cd ui/apps/web
pnpm exec playwright test --project=firefox --retries=0 e2e/shop-years.spec.ts e2e/shop-money.spec.ts  2>&1 | grep -vE 'WebServer|^\s*$|launch|pid=|Browser logs' > /tmp/e2e.txt; R=${PIPESTATUS[0]}
head -45 /tmp/e2e.txt | cut -c1-300; tail -4 /tmp/e2e.txt | cut -c1-200; exit $R
