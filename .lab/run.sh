# chromium
cd ui/apps/web
pnpm exec playwright test --project=chromium --retries=0 e2e/shop-access.spec.ts e2e/shop.spec.ts e2e/shop-people.spec.ts e2e/shop-home.spec.ts  2>&1 | grep -vE 'WebServer|^\s*$|launch|pid=|Browser logs' > /tmp/e2e.txt; R=${PIPESTATUS[0]}
head -45 /tmp/e2e.txt | cut -c1-300; tail -4 /tmp/e2e.txt | cut -c1-200; exit $R
