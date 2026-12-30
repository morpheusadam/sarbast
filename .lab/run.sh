# chromium
cd ui/apps/web; cp ../../../.lab/shot.mjs .shot.mjs; mkdir -p /tmp/lab/shots; ln -s /tmp/lab/shots /tmp/si-shots-realsrv
pnpm exec vite --mode mock --port 5344 --strictPort --host 127.0.0.1 > /tmp/vite.log 2>&1 &
for i in $(seq 1 40); do curl -s -o /dev/null http://127.0.0.1:5344/ && break; sleep 1; done
timeout 900 node .shot.mjs ../../../.lab/jobs.json; R=$?; kill %1; exit $R
