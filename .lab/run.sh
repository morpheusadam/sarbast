pnpm typecheck 2>&1 | grep -E 'error TS|ERR_' | head -40
pnpm i18n:check 2>&1 | tail -4
[ -s .lab/lint.lst ] && xargs pnpm exec eslint --max-warnings 0 --no-warn-ignored < .lab/lint.lst 2>&1 | grep -v noWarnOnMultiple | tail -25 | cut -c1-220
node scripts/check-css.mjs 2>&1 | tail -2
pnpm knip 2>&1 | grep -vE '^\s*$|^\$' | tail -12
