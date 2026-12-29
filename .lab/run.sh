pnpm exec vitest run  2>&1 | grep -vE '^\s*$' | tail -4000 | cut -c1-300
exit ${PIPESTATUS[0]}
