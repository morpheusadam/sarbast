pnpm exec vitest run mock sotun staff import 2>&1 | grep -vE '^\s*$' | tail -40 | cut -c1-300
exit ${PIPESTATUS[0]}
