//! The assistant's read tools answer with the caller's own permissions: a role that may not read a
//! report, the chart or the item list through the API cannot read it through the assistant either.
//! A refused tool returns a normal "not_allowed" answer, not an error.
use sarbast_testkit::harness;
use serde_json::{Value, json};

fn code(v: &Value) -> &str {
    v["code"].as_str().unwrap_or("")
}

#[tokio::test]
async fn assistant_tools_check_the_callers_capabilities() {
    let Some(h) = harness!() else { return };
    // party.manager is allowed to use the assistant and to read parties, nothing else.
    let pm = h.as_role("party.manager").await;

    // Reports need the trade report capability: the direct API refuses, so does the assistant.
    let direct = h
        .exec(
            &pm,
            "sb_trade.report.vat",
            json!({"from": "2026-01-01", "to": "2026-01-31"}),
        )
        .await
        .expect_err("party.manager has no report access");
    assert_eq!(direct.status, 403);
    for report in [
        "vat",
        "aged_receivables",
        "sales_by_customer",
        "sales_today",
    ] {
        let r = h
            .exec(&pm, "sb_assist.report.run", json!({"report": report}))
            .await
            .expect("a refused tool answers normally");
        assert_eq!(code(&r), "not_allowed", "{report}: {r}");
        assert!(
            r.get("result").is_none() && r["data"].is_null(),
            "{report}: {r}"
        );
    }

    // The chart and the item list are other capabilities too.
    for tool in ["sb_assist.account.find", "sb_assist.item.find"] {
        let r = h
            .exec(&pm, tool, json!({"query": "cash"}))
            .await
            .expect("a refused tool answers normally");
        assert_eq!(code(&r), "not_allowed", "{tool}: {r}");
    }

    // What the role may read still works, and text.parse skips the sources it may not read.
    let r = h
        .exec(&pm, "sb_assist.party.find", json!({"query": "ali"}))
        .await
        .expect("party.find");
    assert_ne!(code(&r), "not_allowed", "{r}");
    let r = h
        .exec(
            &pm,
            "sb_assist.text.parse",
            json!({"text": "sold two pins to ali"}),
        )
        .await
        .expect("text.parse");
    assert_ne!(code(&r), "not_allowed", "{r}");

    // A role with the report capability keeps the report.
    let tm = h.as_role("trade.manager").await;
    let r = h
        .exec(&tm, "sb_assist.report.run", json!({"report": "vat"}))
        .await
        .expect("trade.manager runs reports");
    assert_ne!(code(&r), "not_allowed", "{r}");
}
