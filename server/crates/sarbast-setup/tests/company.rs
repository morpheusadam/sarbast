//! Company identity (registration number, e-mail, website, colour) and its pictures, over HTTP
//! against the real kernel (needs the test database).

use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use sarbast_testkit::{Actor, Harness, harness};
use serde_json::{Value, json};

async fn company(h: &Harness, a: &Actor) {
    h.call(
        a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Paper Co" }, "edition_profile": "inventory",
                "profile": { "preset": "iran", "currency": "IRR", "second_currency": "USD", "rounding_minor": "1" } }),
    )
    .await
    .expect("complete");
}

async fn save(h: &Harness, a: &Actor, value: Value) -> Result<Value, sarbast_testkit::ApiError> {
    h.call(
        a,
        "sb_setup.settings.save",
        json!({ "section": "company", "value": value }),
    )
    .await
}

#[tokio::test]
async fn identity_fields_are_checked_and_kept() {
    let Some(h) = harness!() else { return };
    let a = h.actor("coident").await;
    company(&h, &a).await;
    for (key, bad) in [
        ("email", "no-at-sign"),
        ("website", "ftp://example.test"),
        ("website", "not a site"),
        ("brand_color", "red"),
    ] {
        let mut v = json!({ "name": "Paper Co" });
        v[key] = json!(bad);
        assert!(save(&h, &a, v).await.is_err(), "{key}={bad}");
    }
    save(
        &h,
        &a,
        json!({ "name": "Paper Co", "registration_number": "R-1234", "email": "shop@example.test",
                "website": "https://example.test/shop", "brand_color": "#0a7f5a" }),
    )
    .await
    .expect("save");
    // a client that does not know the new fields leaves them alone
    save(&h, &a, json!({ "name": "Paper Co" }))
        .await
        .expect("old client");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .unwrap();
    let c = &s["company"];
    assert_eq!(c["registration_number"], "R-1234");
    assert_eq!(c["email"], "shop@example.test");
    assert_eq!(c["website"], "https://example.test/shop");
    assert_eq!(c["brand_color"], "#0a7f5a");
}

#[tokio::test]
async fn print_parts_default_on_and_the_footer_holds_2000_characters() {
    let Some(h) = harness!() else { return };
    let a = h.actor("coprint").await;
    company(&h, &a).await;
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .unwrap();
    for key in [
        "show_logo",
        "show_stamp",
        "show_phone",
        "show_address",
        "show_item_code",
        "show_words",
    ] {
        assert_eq!(s["print"][key], true, "{key}");
    }
    let mut print = s["print"].clone();
    print["show_phone"] = json!(false);
    print["footer_note"] = json!("پ".repeat(2000));
    h.call(
        &a,
        "sb_setup.settings.save",
        json!({ "section": "print", "value": print }),
    )
    .await
    .expect("save");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .unwrap();
    assert_eq!(s["print"]["show_phone"], false);
    print["footer_note"] = json!("x".repeat(2001));
    let long = h
        .call(
            &a,
            "sb_setup.settings.save",
            json!({ "section": "print", "value": print }),
        )
        .await;
    assert!(long.is_err());
}

#[tokio::test]
async fn pictures_are_checked_stored_removed_and_backed_up() {
    let Some(h) = harness!() else { return };
    let a = h.actor("coart").await;
    company(&h, &a).await;
    let none = h.call(&a, "sb_setup.art.get", json!({})).await.unwrap();
    assert_eq!(none, json!({ "logo": "", "signature": "", "stamp": "" }));

    let png = [
        &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a][..],
        &[0, 0, 0, 0, b'I', b'E', b'N', b'D', 0, 0, 0, 0],
    ]
    .concat();
    let url = format!("data:image/png;base64,{}", B64.encode(&png));
    for bad in [
        format!("data:image/svg+xml;base64,{}", B64.encode(b"<svg/>")),
        format!("data:image/jpeg;base64,{}", B64.encode(&png)),
        format!(
            "data:image/png;base64,{}",
            B64.encode(vec![0x89; 500 * 1024])
        ),
        "https://example.test/logo.png".to_string(),
    ] {
        let r = h
            .call(
                &a,
                "sb_setup.art.save",
                json!({ "kind": "logo", "data": bad }),
            )
            .await;
        assert!(r.is_err());
    }
    for data in [url.as_str(), url.as_str()] {
        h.call(
            &a,
            "sb_setup.art.save",
            json!({ "kind": "logo", "data": data }),
        )
        .await
        .expect("save");
    }
    let got = h.call(&a, "sb_setup.art.get", json!({})).await.unwrap();
    assert_eq!(got["logo"], json!(url));

    let backup = h
        .call(&a, "sb_setup.backup.run", json!({}))
        .await
        .expect("backup");
    assert!(
        backup["content"]
            .as_str()
            .unwrap()
            .contains("setup_company_art")
    );

    h.call(
        &a,
        "sb_setup.art.save",
        json!({ "kind": "logo", "data": "" }),
    )
    .await
    .expect("remove");
    let got = h.call(&a, "sb_setup.art.get", json!({})).await.unwrap();
    assert_eq!(got["logo"], "");
}

/// A company made with its details filled in is opened by the wizard, which sends them empty.
#[tokio::test]
async fn the_wizard_keeps_what_was_filled_in_before_it() {
    let Some(h) = harness!() else { return };
    let a = h.actor("cobefore").await;
    save(
        &h,
        &a,
        json!({ "name": "Paper Co", "tax_id": "T-1", "phone": "0750", "email": "shop@example.test",
                "fiscal_year_start": "04-01" }),
    )
    .await
    .expect("save");
    h.call(
        &a,
        "sb_setup.setup.complete",
        json!({ "company": { "name": "Paper Co", "tax_id": "", "phone": "" }, "edition_profile": "inventory",
                "profile": { "preset": "iran", "currency": "IRR", "calendar": "jalali", "rounding_minor": "1" } }),
    )
    .await
    .expect("complete");
    let s = h
        .call(&a, "sb_setup.settings.get", json!({}))
        .await
        .unwrap();
    let c = &s["company"];
    assert_eq!(c["tax_id"], "T-1");
    assert_eq!(c["phone"], "0750");
    assert_eq!(c["email"], "shop@example.test");
    assert_eq!(c["fiscal_year_start"], "04-01");
}
