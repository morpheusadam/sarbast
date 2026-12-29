//! A backup made on demand is kept, listed and written into the history.
use sarbast_testkit::harness;
use serde_json::json;

#[tokio::test]
async fn a_backup_on_demand_is_kept_and_remembered() {
    let Some(h) = harness!() else { return };
    let a = h.admin.clone();
    let set = h
        .exec(
            &a,
            "sb_setup.settings.save",
            json!({"section": "company", "value": {"name": "Test Shop"}}),
        )
        .await;
    if set.is_err() {
        let ctx = h.ctx(&a);
        sarbast_posting::st::create(
            &ctx,
            "setup",
            "company",
            &sarbast_posting::st::rec(json!({"name": "Test Shop", "base_unit": sarbast_testkit::fixtures::basic_books(&ctx).await.iqd.to_string()})),
            &[],
        )
        .await
        .expect("company");
    }
    let kept = h
        .exec(&a, "sb_setup.backup.auto", json!({"force": true}))
        .await
        .expect("backup");
    let name = kept["file_name"].as_str().expect("name").to_string();
    h.exec(&a, "sb_setup.backup.get", json!({"name": name}))
        .await
        .expect("download");
    let rows = h
        .exec(&a, "sb_setup.backup.history", json!({}))
        .await
        .expect("history")["rows"]
        .clone();
    assert_eq!(rows[0]["action"], "downloaded");
    assert_eq!(rows[1]["action"], "made");
    assert_eq!(rows[1]["file"], name.as_str());
    // a hosted server offers no folder of its own disk
    let folder = h
        .exec(&a, "sb_setup.backup.mirror", json!({}))
        .await
        .expect("mirror");
    assert_eq!(folder["available"], false);
    h.exec(&a, "sb_setup.backup.mirror", json!({"folder": "/tmp"}))
        .await
        .expect_err("not on a server");
}
