import type { AssistantAnswer } from "@sarbast/client-core";
import { isMessageKey, useFormat, useT } from "@sarbast/i18n";
import { Button } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";

import { iqdOf, useDynamicT } from "../lib";
import { Panel } from "../ui";

const AMOUNTS = ["amount", "income", "cost"];

/** The answer to a question: one sentence, the rows behind it and the page that shows more. */
export function AnswerCard({ question, answer }: { question: string; answer: AssistantAnswer }) {
  const t = useT();
  const dyn = useDynamicT();
  const fmt = useFormat();

  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(answer.params)) {
    if (AMOUNTS.includes(k)) params[k] = fmt.money(iqdOf(v));
    else if (k === "count") params[k] = fmt.number(v);
    else if (k === "period") {
      const key = `core.smart.period.${v}`;
      params[k] = isMessageKey(key) ? t(key) : v;
    } else params[k] = v;
  }

  return (
    <Panel title={question}>
      <div className="flex flex-col gap-3" data-testid="smart-answer" data-key={answer.key}>
        <p className="text-body font-semibold">{dyn(`core.assistant.answer.${answer.key}`, params)}</p>
        {answer.rows?.length ? (
          <ul className="divide-y rounded-lg border">
            {answer.rows.map((row, i) => {
              const line = (
                <span className="flex min-h-11 items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate">{row.label}</span>
                  {row.date ? <span className="text-caption text-muted-foreground">{fmt.date(row.date)}</span> : null}
                  {row.qty ? <span className="tabular-nums">{fmt.number(row.qty)}</span> : null}
                  {row.amount ? <span className="font-medium tabular-nums">{fmt.money(iqdOf(row.amount))}</span> : null}
                </span>
              );
              return (
                <li key={`${row.label}-${i}`}>
                  {row.link ? (
                    <Link to={row.link} className="block hover:bg-muted">
                      {line}
                    </Link>
                  ) : (
                    line
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
        {answer.link ? (
          <Button variant="outline" size="sm" className="self-start max-md:min-h-11" render={<Link to={answer.link} />}>
            {t("core.smart.open")}
          </Button>
        ) : null}
      </div>
    </Panel>
  );
}
