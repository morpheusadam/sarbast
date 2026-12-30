# chromium
set -e
OLD=9e1aed1b12d7d248161fe35555abe44bb2ab027d
git fetch -q --depth 1 origin $OLD; git worktree add -q $PWD/../old $OLD
cd $PWD/../old; pnpm install --frozen-lockfile 2>&1 | tail -2; (cd ui/apps/web; pnpm run build:mock 2>&1 | tail -2); cd - >/dev/null
(cd ui/apps/web && pnpm run build:mock 2>&1 | tail -1)
(cd $PWD/../old/ui/apps/web && exec pnpm exec vite preview --mode mock --outDir dist-mock --port 5371 --strictPort --host 127.0.0.1 >/dev/null 2>&1) &
(cd ui/apps/web && exec pnpm exec vite preview --mode mock --outDir dist-mock --port 5372 --strictPort --host 127.0.0.1 >/dev/null 2>&1) &
for p in 5371 5372; do for i in $(seq 1 40); do curl -s -o /dev/null http://127.0.0.1:$p/ && break; sleep 1; done; done
timeout 1800 node .lab/cmp.mjs http://127.0.0.1:5371 http://127.0.0.1:5372 /tmp/lab/shots
cut -c1-260 /tmp/lab/shots/report.txt
