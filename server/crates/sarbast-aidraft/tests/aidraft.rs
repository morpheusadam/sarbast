//! AI draft container: create, update, preview, discard, list, confirm; version check,
//! idempotent retry, the 200 cap, owner isolation, the ai.* settings gate, door forbids and
//! audit source (needs the test database).

use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::harness;
use sarbast_testkit::{Actor, Harness};
use serde_json::{Value, json};
use sotun_kernel::{Ctx, Principal};
use sotun_types::Door;

fn door_ctx(h: &Harness, a: &Actor, door: Door) -> Ctx {
    Ctx::new(
        &h.kernel,
        Principal {
            user_id: Some(a.user_id),
            tenant_id: Some(a.tenant_id),
            roles: a.roles.clone(),
            operator: false,
            ..Principal::default()
        },
        door,
    )
}

async fn on(
    h: &Harness,
    a: &Actor,
    door: Door,
    cap: &str,
    input: Value,
) -> Result<Value, sotun_types::Error> {
    h.kernel.execute(door_ctx(h, a, door), cap, input).await
}

async fn till(h: &Harness) -> String {
    let ctx = h.ctx(&h.admin);
    let books = basic_books(&ctx).await;
    let r = st::create(
        &ctx,
        "money",
        "cash_account",
        &st::rec(json!({"code": "C1", "name": "Till", "kind": "cash",
            "unit": books.iqd.to_string(), "account": books.account("cash").to_string()})),
        &[],
    )
    .await
    .expect("till");
    st::id_of(&r).unwrap().to_string()
}

fn receipt(account: &str, amount: &str) -> Value {
    json!({"kind": "receipt", "payload": {"account_id": account, "amount_minor": amount,
        "date": "2026-03-05"}, "source_text": "received cash", "summary": "cash in"})
}

async fn settings(h: &Harness, v: Value) {
    h.exec(
        &h.admin,
        "sb_assist.settings.save",
        json!({ "settings": v }),
    )
    .await
    .expect("settings save");
}

#[tokio::test]
async fn create_list_preview_update_discard() {
    let Some(h) = harness!() else { return };
    let acc = till(&h).await;
    let u = h.as_role("money.manager").await;
    let d = h
        .exec(&u, "sb_assist.draft.create", receipt(&acc, "250000"))
        .await
        .expect("create");
    let id = d["draft_id"].as_str().unwrap().to_string();
    assert_eq!(d["state"], "open");
    assert_eq!(d["payload"]["amount_minor"], "250000");

    // nothing posted: the draft is only a row
    let list = h.exec(&u, "sb_assist.draft.list", json!({})).await.unwrap();
    assert_eq!(list["drafts"].as_array().unwrap().len(), 1);

    // the inbox hook made one item
    let ctx = h.ctx(&h.admin);
    let items = st::list(
        &ctx,
        "setup",
        "inbox_item",
        Some(json!({"source": format!("ai_draft:{id}")})),
        &[],
        5,
    )
    .await
    .unwrap();
    assert_eq!(items.len(), 1);

    let p = h
        .exec(&u, "sb_assist.draft.preview", json!({"draft_id": id}))
        .await
        .unwrap();
    assert!(p["blocking"].as_array().unwrap().is_empty());
    assert_eq!(p["journal"].as_array().unwrap().len(), 2);

    // version check: a stale version is refused, the right one passes
    let v = d["version"].as_i64().unwrap();
    let up = h
        .exec(
            &u,
            "sb_assist.draft.update",
            json!({"draft_id": id, "expected_version": v, "payload": {"amount_minor": "300000"}}),
        )
        .await
        .expect("update");
    assert_eq!(up["payload"]["amount_minor"], "300000");
    h.exec(
        &u,
        "sb_assist.draft.update",
        json!({"draft_id": id, "expected_version": v, "payload": {"amount_minor": "1"}}),
    )
    .await
    .expect_err("stale version");

    // bad amounts are refused (no floats, no zero)
    h.exec(&u, "sb_assist.draft.create", receipt(&acc, "0"))
        .await
        .expect_err("zero");
    let mut f = receipt(&acc, "1");
    f["payload"]["amount_minor"] = json!(1.5);
    h.exec(&u, "sb_assist.draft.create", f)
        .await
        .expect_err("float");

    h.exec(&u, "sb_assist.draft.discard", json!({"draft_id": id}))
        .await
        .expect("discard");
    let again = h
        .exec(&u, "sb_assist.draft.discard", json!({"draft_id": id}))
        .await
        .expect("idempotent");
    assert_eq!(again["replayed"], true);
    let open = h.exec(&u, "sb_assist.draft.list", json!({})).await.unwrap();
    assert!(open["drafts"].as_array().unwrap().is_empty());
    h.exec(&u, "sb_assist.draft.confirm", json!({"draft_id": id}))
        .await
        .expect_err("discarded");
}

#[tokio::test]
async fn idempotent_create_and_cap() {
    let Some(h) = harness!() else { return };
    let acc = till(&h).await;
    let u = h.as_role("money.manager").await;
    let ctx = door_ctx(&h, &u, Door::Internal).with_idempotency_key(Some("k-1".into()));
    let a = h
        .kernel
        .execute(ctx, "sb_assist.draft.create", receipt(&acc, "5"))
        .await
        .unwrap();
    let ctx = door_ctx(&h, &u, Door::Internal).with_idempotency_key(Some("k-1".into()));
    let b = h
        .kernel
        .execute(ctx, "sb_assist.draft.create", receipt(&acc, "5"))
        .await
        .unwrap();
    assert_eq!(a["draft_id"], b["draft_id"]);
    assert_eq!(b["replayed"], true);

    for _ in 0..199 {
        h.exec(&u, "sb_assist.draft.create", receipt(&acc, "7"))
            .await
            .expect("under cap");
    }
    let e = h
        .exec(&u, "sb_assist.draft.create", receipt(&acc, "7"))
        .await
        .expect_err("201st");
    assert!(format!("{e:?}").contains("too_many_drafts"), "{e:?}");
}

#[tokio::test]
async fn owner_isolation() {
    let Some(h) = harness!() else { return };
    let acc = till(&h).await;
    let a = h.as_role("money.manager").await;
    let b = h.as_role("money.manager").await;
    let d = h
        .exec(&a, "sb_assist.draft.create", receipt(&acc, "9"))
        .await
        .unwrap();
    let id = d["draft_id"].as_str().unwrap();
    assert!(
        h.exec(&b, "sb_assist.draft.list", json!({})).await.unwrap()["drafts"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    for cap in ["preview", "discard", "confirm"] {
        h.exec(
            &b,
            &format!("sb_assist.draft.{cap}"),
            json!({"draft_id": id}),
        )
        .await
        .expect_err("not theirs");
    }
}

#[tokio::test]
async fn confirm_policy_and_roles() {
    let Some(h) = harness!() else { return };
    let acc = till(&h).await;
    let m = h.as_role("money.manager").await;
    let ctx = h.ctx(&h.admin);
    let party = st::create(
        &ctx,
        "party",
        "party",
        &st::rec(json!({"code": "C001", "name": "Customer", "kind": "customer"})),
        &[],
    )
    .await
    .expect("party");
    let party = st::id_of(&party).unwrap().to_string();
    let mut r = receipt(&acc, "250000");
    r["payload"]["party_id"] = json!(party);
    let d = h.exec(&m, "sb_assist.draft.create", r).await.unwrap();
    let id = d["draft_id"].as_str().unwrap().to_string();
    let ask = json!({"draft_id": id, "user_said_yes": true});

    // default: ai.allow_confirm is OFF, so Ai and Mcp doors are refused with needs_human
    for door in [Door::Ai, Door::Mcp] {
        let e = on(&h, &m, door, "sb_assist.draft.confirm", ask.clone())
            .await
            .expect_err("off");
        assert!(format!("{e:?}").contains("needs_human"), "{e:?}");
    }
    let l = h.exec(&m, "sb_assist.draft.list", json!({})).await.unwrap();
    assert_eq!(l["drafts"][0]["state"], "open");

    // ON, but no user_said_yes, or amount above the max, or a human-only kind: still refused
    settings(
        &h,
        json!({"ai.allow_confirm": true, "ai.max_confirm_minor": "100000"}),
    )
    .await;
    on(
        &h,
        &m,
        Door::Ai,
        "sb_assist.draft.confirm",
        json!({"draft_id": id}),
    )
    .await
    .expect_err("no yes");
    on(&h, &m, Door::Ai, "sb_assist.draft.confirm", ask.clone())
        .await
        .expect_err("over max");
    settings(&h, json!({"ai.max_confirm_minor": "1000000"})).await;

    // a role without Post rights cannot confirm, and its draft stays open
    let viewer = h.as_role("money.viewer").await;
    let mut vr = receipt(&acc, "10");
    vr["payload"]["party_id"] = json!(party);
    let vd = h.exec(&viewer, "sb_assist.draft.create", vr).await.unwrap();
    on(
        &h,
        &viewer,
        Door::Internal,
        "sb_assist.draft.confirm",
        json!({"draft_id": vd["draft_id"]}),
    )
    .await
    .expect_err("viewer cannot post");
    let vl = h
        .exec(&viewer, "sb_assist.draft.list", json!({}))
        .await
        .unwrap();
    assert_eq!(vl["drafts"][0]["state"], "open");

    // stale version refused
    let stale = json!({"draft_id": id, "user_said_yes": true, "expected_version": 99});
    on(&h, &m, Door::Ai, "sb_assist.draft.confirm", stale)
        .await
        .expect_err("stale");

    // allowed: posts under the user's role, once; a retry returns the same result
    let ok = on(&h, &m, Door::Ai, "sb_assist.draft.confirm", ask.clone())
        .await
        .expect("confirm");
    assert_eq!(ok["state"], "confirmed");
    assert_eq!(ok["replayed"], false);
    let again = on(&h, &m, Door::Ai, "sb_assist.draft.confirm", ask)
        .await
        .expect("retry");
    assert_eq!(again["replayed"], true);
    assert_eq!(again["result"], ok["result"]);

    // audit rows carry the channel
    let ev = st::list_all(
        &ctx,
        "aidraft",
        "ai_draft_event",
        Some(json!({"draft": id})),
        &[],
    )
    .await
    .unwrap();
    assert!(
        ev.iter().any(|e| st::str_of(e, "action") == Some("confirm")
            && st::str_of(e, "channel") == Some("ai"))
    );
    assert!(
        ev.iter()
            .any(|e| st::str_of(e, "action") == Some("confirm_refused")
                && st::str_of(e, "channel") == Some("ai"))
    );
    assert!(
        ev.iter()
            .any(|e| st::str_of(e, "action") == Some("confirm_refused")
                && st::str_of(e, "channel") == Some("mcp"))
    );
}

#[tokio::test]
async fn doors_cannot_reach_post_or_admin() {
    let Some(h) = harness!() else { return };
    let acc = till(&h).await;
    for door in [Door::Mcp, Door::Ai] {
        on(&h, &h.admin, door, "sb_money.payment.save", json!({"kind": "receipt", "account_id": acc, "amount_minor": "5", "date": "2026-03-05"}))
            .await
            .expect_err("Post tier is not on this door");
        on(
            &h,
            &h.admin,
            door,
            "sb_assist.settings.save",
            json!({"settings": {"ai.allow_confirm": true}}),
        )
        .await
        .expect_err("settings save is not on this door");
        on(&h, &h.admin, door, "sb_assist.settings.get", json!({}))
            .await
            .expect_err("settings get is not on this door");
    }
    // the models are written only through capabilities
    for m in ["ai_draft", "ai_setting", "ai_draft_event"] {
        let e = h
            .create(&h.admin, "aidraft", m, json!({}))
            .await
            .expect_err("write-only");
        assert_eq!(e.status.as_u16(), 403, "{m}: {e}");
    }
}
