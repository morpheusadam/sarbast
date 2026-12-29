# chromium
cd ui/apps/web
pnpm exec playwright test --project=chromium --retries=0 e2e/club.spec.ts --repeat-each=3  2>&1 | grep -vE 'WebServer|^\s*$|launch|pid=|Browser logs' > /tmp/e2e.txt; R=${PIPESTATUS[0]}
head -45 /tmp/e2e.txt | cut -c1-300; tail -4 /tmp/e2e.txt | cut -c1-200; exit $R
