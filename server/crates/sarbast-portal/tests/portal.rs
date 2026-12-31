//! The customer page from both sides: the shop's capabilities and the public routes under `/c/`.

use axum::body::Body;
use axum::http::{HeaderMap, Method, Request, StatusCode, header};
use sarbast_posting::st;
use sarbast_testkit::fixtures::basic_books;
use sarbast_testkit::{Harness, harness};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use tower::ServiceExt as _;

async fn make(ctx: &Ctx, app: &str, model: &str, v: Value) -> String {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .expect("create");
    st::id_of(&r).expect("id").to_string()
}

struct Shop {
    h: Harness,
    customer: String,
    other: String,
    till: String,
    invoice: String,
    other_invoice: String,
}

impl Shop {
    async fn open(h: Harness, edition: &str) -> Shop {
        let ctx = h.ctx(&h.admin);
        let books = basic_books(&ctx).await;
        // the fixture's books already have their company
        let company = st::list(&ctx, "setup", "company", None, &[], 1)
            .await
            .expect("company");
        let row = &company[0];
        let patch = st::rec(json!({"name": "Test Shop", "edition_profile": edition,
            "phone": "07500000000", "setup_done": true}));
        let version = st::int_of(row, "version").expect("version");
        st::update(
            &ctx,
            "setup",
            "company",
            st::id_of(row).expect("id"),
            version,
            &patch,
            &[],
        )
        .await
        .expect("edition");
        let customer = make(
            &ctx,
            "party",
            "party",
            json!({"code": "C-0001", "name": "Ali <b>", "kind": "customer",
            "active": true, "phone": "0935 000 0001", "notes": "SECRET-NOTE"}),
        )
        .await;
        let other = make(
            &ctx,
            "party",
            "party",
            json!({"code": "C-0002", "name": "Sara", "kind": "customer",
            "active": true}),
        )
        .await;
        let till = make(&ctx, "money", "cash_account", json!({"code": "T", "name": "Till", "kind": "cash",
            "unit": books.iqd.to_string(), "account": books.account("cash").to_string(), "active": true})).await;
        let mut s = Shop {
            h,
            customer,
            other,
            till,
            invoice: String::new(),
            other_invoice: String::new(),
        };
        // words-only sales belong to Sales & Inventory
        if edition == "inventory" {
            s.invoice = s.sale(&s.customer.clone(), "Blue cup", "10000").await;
            s.other_invoice = s.sale(&s.other.clone(), "Red plate", "7000").await;
        }
        s
    }

    async fn sale(&self, party: &str, what: &str, price: &str) -> String {
        let v = json!({"kind": "sale", "party_id": party, "date": "2026-03-01", "post": true,
            "notes": "SECRET-NOTE", "lines": [{"description": what, "qty": "1", "unit_price_minor": price}]});
        let out = self.call("sb_trade.invoice.save", v).await;
        out["id"].as_str().expect("invoice id").to_string()
    }

    async fn call(&self, cap: &str, v: Value) -> Value {
        self.h
            .call(&self.h.admin, cap, v)
            .await
            .unwrap_or_else(|e| panic!("{cap}: {e} {}", e.body))
    }

    async fn refused(&self, cap: &str, v: Value) -> String {
        let e = self
            .h
            .call(&self.h.admin, cap, v)
            .await
            .expect_err("must be refused");
        e.body["errors"][0]["code"]
            .as_str()
            .unwrap_or(&e.code)
            .to_string()
    }

    async fn link(&self, party: &str) -> String {
        let l = self
            .call("sb_portal.link.create", json!({"party_id": party}))
            .await;
        l["path"].as_str().expect("path").to_string()
    }

    async fn request(
        &self,
        method: Method,
        path: &str,
        fields: &[(&str, &[u8])],
    ) -> (StatusCode, HeaderMap, String) {
        let mut body = Vec::new();
        for (name, value) in fields {
            body.extend_from_slice(
                format!("--XX\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n")
                    .as_bytes(),
            );
            body.extend_from_slice(value);
            body.extend_from_slice(b"\r\n");
        }
        body.extend_from_slice(b"--XX--\r\n");
        let mut req = Request::builder()
            .method(method)
            .uri(path)
            .header(header::CONTENT_TYPE, "multipart/form-data; boundary=XX")
            .body(Body::from(body))
            .expect("request");
        req.extensions_mut()
            .insert(axum::extract::ConnectInfo(std::net::SocketAddr::from((
                [127, 0, 0, 1],
                40000,
            ))));
        let resp = self.h.app.clone().oneshot(req).await.expect("infallible");
        let status = resp.status();
        let headers = resp.headers().clone();
        let bytes = axum::body::to_bytes(resp.into_body(), 4 * 1024 * 1024)
            .await
            .expect("body");
        (
            status,
            headers,
            String::from_utf8_lossy(&bytes).into_owned(),
        )
    }

    async fn page(&self, path: &str) -> (StatusCode, String) {
        let (s, _, b) = self.request(Method::GET, path, &[]).await;
        (s, b)
    }

    async fn claim(&self, path: &str, fields: &[(&str, &str)]) -> (StatusCode, String) {
        let fields: Vec<(&str, &[u8])> = fields.iter().map(|(k, v)| (*k, v.as_bytes())).collect();
        let (s, _, b) = self
            .request(Method::POST, &format!("{path}/pay?l=en"), &fields)
            .await;
        (s, b)
    }

    async fn payments(&self) -> usize {
        st::list_all(&self.h.ctx(&self.h.admin), "money", "payment", None, &[])
            .await
            .expect("payments")
            .len()
    }
}

#[tokio::test]
async fn a_currency_settled_to_zero_stays_on_the_page() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "inventory").await;
    let link = s.link(&s.customer).await;
    for side in ["owes_us", "we_owe"] {
        s.call(
            "sb_ledger.opening.post",
            json!({"date": "2026-03-02", "lines": [{"party_id": s.customer, "side": side,
                "amount_minor": "400", "unit": "USD", "base_minor": "524000"}]}),
        )
        .await;
    }
    let (_, body) = s.page(&format!("{link}?l=en")).await;
    assert!(body.contains("Settled in dollars"), "{body}");
}

#[tokio::test]
async fn the_page_shows_only_the_customers_own_account() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "inventory").await;
    let link = s.link(&s.customer).await;
    let draft = json!({"kind": "sale", "party_id": s.customer, "date": "2026-03-02", "post": false,
        "lines": [{"description": "DRAFT-LINE", "qty": "1", "unit_price_minor": "555000"}]});
    s.call("sb_trade.invoice.save", draft).await;

    let logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    s.call("sb_setup.art.save", json!({"kind": "logo", "data": logo}))
        .await;

    let (status, headers, body) = s.request(Method::GET, &format!("{link}?l=en"), &[]).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        body.contains("<img class=\"logo\" src=\"data:image/png;base64,iVBOR"),
        "{body}"
    );
    assert_eq!(headers["cache-control"], "no-store");
    assert_eq!(headers["referrer-policy"], "no-referrer");
    assert_eq!(headers["x-robots-tag"], "noindex, nofollow");
    assert!(
        headers["content-security-policy"]
            .to_str()
            .unwrap()
            .starts_with("default-src 'none'; style-src 'sha256-")
    );
    assert!(
        body.contains("Test Shop") && body.contains("You owe <bdi>10,000 dinar</bdi>"),
        "{body}"
    );
    assert!(body.contains("Ali &lt;b&gt;") && !body.contains("Ali <b>"));
    assert!(
        !body.contains("SECRET-NOTE")
            && !body.contains("555,000")
            && !body.contains("7,000")
            && !body.contains("Sara")
    );
    assert!(body.len() < 20_000, "page is {} bytes", body.len());
    println!("account page: {} bytes", body.len());

    // Persian first, right to left, with its own digits
    let (_, fa) = s.page(&link).await;
    assert!(
        fa.contains("dir=\"rtl\"") && fa.contains("شما <bdi>۱۰٬۰۰۰ دینار</bdi> بدهکارید"),
        "{fa}"
    );

    let (status, inv) = s.page(&format!("{link}/i/{}?l=en", s.invoice)).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        inv.contains("Blue cup") && !inv.contains("SECRET-NOTE"),
        "{inv}"
    );
    let (status, _) = s.page(&format!("{link}/i/{}", s.other_invoice)).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "another customer's invoice");

    let listed = s
        .call("sb_portal.link.list", json!({"party_id": s.customer}))
        .await;
    assert_eq!(listed["items"].as_array().unwrap().len(), 1);
    assert!(listed["items"][0]["last_opened_at"].is_string(), "{listed}");
}

#[tokio::test]
async fn a_link_that_does_not_open_always_answers_the_same() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "inventory").await;
    let link = s.link(&s.customer).await;
    let second = s.link(&s.customer).await;
    assert_ne!(link, second);

    // unknown secret, unknown workspace, nonsense
    let mut wrong = link.clone();
    wrong.replace_range(
        wrong.len() - 4..,
        if link.ends_with("AAAA") {
            "BBBB"
        } else {
            "AAAA"
        },
    );
    let nowhere = format!(
        "/c/{}",
        sarbast_portal::token::join(uuid::Uuid::new_v4(), &sarbast_portal::token::secret())
    );
    let (_, unknown) = s.page(&wrong).await;
    for path in [wrong.as_str(), &nowhere, "/c/abc"] {
        let (status, body) = s.page(path).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
        assert_eq!(body, unknown.replace(&wrong, path), "{path}");
    }

    // expired
    let ctx = s.h.ctx(&s.h.admin);
    let secret = &link[3 + 22..];
    let row = st::find_one(
        &ctx,
        "portal",
        "link",
        json!({"token_hash": sarbast_portal::token::hash(secret)}),
    )
    .await
    .unwrap()
    .expect("link row");
    assert!(st::str_of(&row, "token_hash") != Some(secret));
    let patch = st::rec(json!({"expires_at": "2020-01-01T00:00:00Z"}));
    st::update(
        &ctx,
        "portal",
        "link",
        st::id_of(&row).unwrap(),
        st::int_of(&row, "version").unwrap(),
        &patch,
        &[],
    )
    .await
    .unwrap();
    assert_eq!(
        s.page(&link).await,
        (StatusCode::NOT_FOUND, unknown.clone())
    );

    // revoked
    assert_eq!(s.page(&second).await.0, StatusCode::OK);
    let out = s
        .call("sb_portal.link.revoke", json!({"party_id": s.customer}))
        .await;
    assert_eq!(out["revoked"], 1);
    assert_eq!(
        s.page(&second).await,
        (StatusCode::NOT_FOUND, unknown.clone())
    );

    // a customer switched off
    let third = s.link(&s.other).await;
    let other = uuid::Uuid::parse_str(&s.other).unwrap();
    let row = st::get(&ctx, "party", "party", other).await.unwrap();
    st::update(
        &ctx,
        "party",
        "party",
        other,
        st::int_of(&row, "version").unwrap(),
        &st::rec(json!({"active": false})),
        &[],
    )
    .await
    .unwrap();
    assert_eq!(s.page(&third).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        s.refused("sb_portal.link.create", json!({"party_id": s.other}))
            .await,
        "portal.not_a_customer"
    );
}

#[tokio::test]
async fn a_preview_accepts_nothing() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "inventory").await;
    let p = s
        .call(
            "sb_portal.link.create",
            json!({"party_id": s.customer, "preview": true}),
        )
        .await;
    let path = p["path"].as_str().unwrap();
    let (status, body) = s.page(&format!("{path}?l=en")).await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("Preview:") && !body.contains("<form"));
    let (status, _) = s
        .claim(
            path,
            &[("target", "@IQD"), ("amount", "1"), ("method", "cash")],
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let listed = s
        .call("sb_portal.link.list", json!({"party_id": s.customer}))
        .await;
    assert_eq!(listed["items"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn another_edition_has_no_customer_page() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "gold").await;
    let e =
        s.h.call(
            &s.h.admin,
            "sb_portal.link.create",
            json!({"party_id": s.customer}),
        )
        .await
        .expect_err("gold");
    assert_eq!(e.code, "module_disabled", "{}", e.body);
}

#[tokio::test]
async fn a_reported_payment_waits_and_becomes_one_receipt() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "inventory").await;
    let link = s.link(&s.customer).await;
    let paid = s.payments().await;

    let target = s.invoice.clone();
    let base = [
        ("target", target.as_str()),
        ("method", "transfer"),
        ("reference", "TR-1"),
        ("nonce", "n1"),
    ];
    let with = |amount: &'static str| {
        let mut v = base.to_vec();
        v.push(("amount", amount));
        v
    };
    let (status, body) = s.claim(&link, &with("10001")).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert!(body.contains("more than what is left"));
    assert!(
        s.claim(&link, &with("0"))
            .await
            .1
            .contains("Write an amount")
    );

    // a slip that is not a picture, then a real one
    let mut fields: Vec<(&str, &[u8])> = with("4000")
        .iter()
        .map(|(k, v)| (*k, v.as_bytes()))
        .collect();
    fields.push(("photo", b"%PDF-1.4"));
    let (status, _, body) = s
        .request(Method::POST, &format!("{link}/pay?l=en"), &fields)
        .await;
    assert!(
        status == StatusCode::UNPROCESSABLE_ENTITY && body.contains("Only a JPG"),
        "{body}"
    );
    fields.pop();
    let png: &[u8] = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\x00IEND\xaeB`\x82";
    fields.push(("photo", png));
    let (status, headers, body) = s
        .request(Method::POST, &format!("{link}/pay?l=en"), &fields)
        .await;
    assert_eq!(status, StatusCode::SEE_OTHER, "{body}");
    assert!(
        headers["location"]
            .to_str()
            .unwrap()
            .ends_with("?l=en&done=1")
    );
    // the same form sent again keeps one claim
    assert_eq!(s.claim(&link, &with("4000")).await.0, StatusCode::SEE_OTHER);
    assert_eq!(s.payments().await, paid, "nothing in the books yet");

    // what waits counts against what is left, and a repeated tracking number asks first
    let again = |amount: &'static str, nonce: &'static str| {
        [
            ("target", target.as_str()),
            ("method", "transfer"),
            ("reference", "TR-1"),
            ("amount", amount),
            ("nonce", nonce),
        ]
    };
    assert!(
        s.claim(&link, &again("6001", "n2"))
            .await
            .1
            .contains("more than what is left")
    );
    assert!(
        s.claim(&link, &again("1000", "n3"))
            .await
            .1
            .contains("already recorded")
    );

    let list = s.call("sb_portal.claim.list", json!({})).await;
    assert_eq!(list["pending"], 1, "{list}");
    let claim = list["items"][0].clone();
    assert_eq!(claim["amount"], json!({"unit": "IQD", "minor": "4000"}));
    assert_eq!(claim["party_name"], "Ali <b>");
    let files = s
        .call(
            "sb_setup.attachment.list",
            json!({"owner_kind": "portal_claim", "owner_id": claim["id"]}),
        )
        .await;
    assert_eq!(files["links"].as_array().map(Vec::len), Some(1), "{files}");
    // the one who accepts payments may look at the slip
    let cashier = s.h.as_role("money.manager").await;
    let seen =
        s.h.call(&cashier, "sb_portal.claim.list", json!({}))
            .await
            .expect("claims");
    let slip =
        s.h.call(
            &cashier,
            "sb_setup.attachment.get",
            json!({"link_id": seen["items"][0]["slip_id"]}),
        )
        .await
        .expect("slip");
    assert!(
        slip["data_url"]
            .as_str()
            .is_some_and(|u| u.starts_with("data:image/png")),
        "{slip}"
    );

    let input = json!({"id": claim["id"], "account_id": s.till});
    let (a, b) = tokio::join!(
        s.h.call(&s.h.admin, "sb_portal.claim.approve", input.clone()),
        s.h.call(&s.h.admin, "sb_portal.claim.approve", input.clone()),
    );
    assert_eq!(
        u8::from(a.is_ok()) + u8::from(b.is_ok()),
        1,
        "exactly one of two clicks: {a:?} {b:?}"
    );
    assert_eq!(s.payments().await, paid + 1);
    assert!(
        s.h.call(&s.h.admin, "sb_portal.claim.approve", input)
            .await
            .is_err()
    );
    let (_, body) = s.page(&format!("{link}?l=en")).await;
    assert!(
        body.contains("You owe <bdi>6,000 dinar</bdi>") && body.contains("Accepted"),
        "{body}"
    );
}

#[tokio::test]
async fn a_claim_on_an_invoice_paid_at_the_counter_goes_on_account() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "inventory").await;
    let theirs = s.link(&s.other).await;
    let link = s.link(&s.customer).await;
    let fields = |target: &'static str, nonce: &'static str| {
        [
            ("target", target.to_string()),
            ("method", "transfer".into()),
            ("reference", "SHARED-7".into()),
            ("amount", "4000".into()),
            ("nonce", nonce.into()),
        ]
    };
    let send = async |path: &str, f: [(&str, String); 5]| {
        let f: Vec<(&str, &str)> = f.iter().map(|(k, v)| (*k, v.as_str())).collect();
        s.claim(path, &f).await
    };
    // another customer's tracking number is none of this customer's business
    let mut first = fields("", "a");
    first[0].1 = s.other_invoice.clone();
    assert_eq!(send(&theirs, first).await.0, StatusCode::SEE_OTHER);
    let mut mine = fields("", "b");
    mine[0].1 = s.invoice.clone();
    let (status, body) = send(&link, mine).await;
    assert_eq!(status, StatusCode::SEE_OTHER, "{body}");

    let list = s.call("sb_portal.claim.list", json!({})).await;
    let claim = list["items"][0].clone();
    assert_eq!(claim["duplicate"], false, "{claim}");
    assert_eq!(claim["slip_id"], Value::Null, "{claim}");
    s.call(
        "sb_money.payment.save",
        json!({"kind": "receipt", "party_id": s.customer, "account_id": s.till, "amount_minor": "10000",
            "date": "2026-03-02", "method": "cash", "invoice_id": s.invoice}),
    )
    .await;
    let paid = s.payments().await;
    let input = json!({"id": claim["id"], "account_id": s.till});
    assert_eq!(
        s.refused("sb_portal.claim.approve", input).await,
        "over_allocation"
    );
    assert_eq!(s.payments().await, paid);
    s.call(
        "sb_portal.claim.approve",
        json!({"id": claim["id"], "account_id": s.till, "on_account": true}),
    )
    .await;
    assert_eq!(s.payments().await, paid + 1);
}

#[tokio::test]
async fn a_rejected_claim_shows_its_reason_and_a_cheque_keeps_its_number() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "inventory").await;
    let link = s.link(&s.customer).await;
    let fields = [
        ("target", "@IQD"),
        ("amount", "۳۰۰۰"),
        ("method", "cheque"),
        ("nonce", "a"),
    ];
    assert!(s.claim(&link, &fields).await.1.contains("due date"));
    let mut full = fields.to_vec();
    full.extend([("due", "2027-02-01"), ("reference", "555111")]);
    assert_eq!(s.claim(&link, &full).await.0, StatusCode::SEE_OTHER);
    let claim = s.call("sb_portal.claim.list", json!({})).await["items"][0].clone();
    s.call(
        "sb_portal.claim.reject",
        json!({"id": claim["id"], "reason": "Not in our bank"}),
    )
    .await;
    assert!(
        s.page(&format!("{link}?l=en"))
            .await
            .1
            .contains("Reason: Not in our bank")
    );

    full.retain(|f| f.0 != "nonce");
    full.push(("nonce", "b"));
    assert_eq!(s.claim(&link, &full).await.0, StatusCode::SEE_OTHER);
    let claim = s.call("sb_portal.claim.list", json!({})).await["items"][0].clone();
    s.call(
        "sb_portal.claim.approve",
        json!({"id": claim["id"], "account_id": s.till}),
    )
    .await;
    let cheques = st::list_all(&s.h.ctx(&s.h.admin), "money", "cheque", None, &[])
        .await
        .unwrap();
    assert_eq!(cheques.len(), 1);
    assert_eq!(st::str_of(&cheques[0], "number"), Some("555111"));
    assert!(
        s.page(&format!("{link}?l=en"))
            .await
            .1
            .contains("With the shop")
    );
}

#[tokio::test]
async fn a_new_customer_signs_up_waits_and_is_accepted() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "inventory").await;
    let off = s.call("sb_portal.setting.get", json!({})).await;
    assert!(off["register_path"].is_null());
    assert_eq!(
        s.refused(
            "sb_portal.setting.save",
            json!({"public_url": "shop.example.test"})
        )
        .await,
        "portal.bad_address"
    );
    let on = s
        .call(
            "sb_portal.setting.save",
            json!({"public_url": "https://shop.example.test/", "register": "new"}),
        )
        .await;
    let join = on["register_path"].as_str().unwrap().to_string();
    assert_eq!(
        on["register_url"],
        format!("https://shop.example.test{join}")
    );
    assert!(
        s.page(&format!("{join}?l=en"))
            .await
            .1
            .contains("Open an account at Test Shop")
    );

    let post = |name: &'static str, mobile: &'static str| {
        let s = &s;
        let join = join.clone();
        async move {
            s.request(
                Method::POST,
                &format!("{join}?l=en"),
                &[("name", name.as_bytes()), ("mobile", mobile.as_bytes())],
            )
            .await
        }
    };
    let (status, headers, body) = post("New Person", "۰۹۳۵۰۰۰۰۰۰۲").await;
    assert_eq!(status, StatusCode::SEE_OTHER, "{body}");
    let own = headers["location"]
        .to_str()
        .unwrap()
        .split('?')
        .next()
        .unwrap()
        .to_string();
    assert!(s.page(&format!("{own}?l=en")).await.1.contains("waiting"));

    // a number the shop knows is answered like any other; only the shop is told whose it is
    let (status, headers, body) = post("Ali again", "+98 935 000 0001").await;
    assert_eq!(status, StatusCode::SEE_OTHER, "{body}");
    let theirs = headers["location"].to_str().unwrap().to_string();
    let page = s.page(&theirs).await.1;
    assert!(
        page.contains("waiting") && !page.contains("Ali &lt;b&gt;"),
        "{page}"
    );
    let list = s.call("sb_portal.registration.list", json!({})).await;
    assert_eq!(list["items"][0]["known"], "Ali <b>", "{list}");
    assert!(list["items"][1]["known"].is_null(), "{list}");
    s.call(
        "sb_portal.registration.reject",
        json!({"id": list["items"][0]["id"]}),
    )
    .await;

    let list = s.call("sb_portal.registration.list", json!({})).await;
    assert_eq!(list["pending"], 1);
    assert_eq!(list["items"][0]["mobile"], "09350000002");
    let id = list["items"][0]["id"].clone();
    assert_eq!(
        s.refused(
            "sb_portal.registration.approve",
            json!({"id": id, "name": "Sara"})
        )
        .await,
        "party.name_taken"
    );
    let party = s
        .call("sb_portal.registration.approve", json!({"id": id}))
        .await["party_id"]
        .as_str()
        .unwrap()
        .to_string();
    let row = st::get(
        &s.h.ctx(&s.h.admin),
        "party",
        "party",
        party.parse().unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(st::str_of(&row, "code"), Some("C-0003"));
    let (status, body) = s.page(&format!("{own}?l=en")).await;
    assert!(
        status == StatusCode::OK && body.contains("Your account is settled"),
        "{body}"
    );

    let (_, headers, _) = post("Refused One", "09350000003").await;
    let own = headers["location"]
        .to_str()
        .unwrap()
        .split('?')
        .next()
        .unwrap()
        .to_string();
    let list = s.call("sb_portal.registration.list", json!({})).await;
    s.call(
        "sb_portal.registration.reject",
        json!({"id": list["items"][0]["id"], "reason": "Unknown"}),
    )
    .await;
    assert!(
        s.page(&format!("{own}?l=en"))
            .await
            .1
            .contains("not accepted")
    );

    // with no code to type, one address gets five sign-ups a minute
    for _ in 0..2 {
        assert_eq!(post("x", "1").await.0, StatusCode::UNPROCESSABLE_ENTITY);
    }
    assert_eq!(post("x", "1").await.0, StatusCode::TOO_MANY_REQUESTS);

    // a new sign-up link stops the old one
    s.call("sb_portal.setting.save", json!({"register": "new"}))
        .await;
    assert_eq!(s.page(&join).await.0, StatusCode::NOT_FOUND);
}

/// A panel on this machine that accepts everything and remembers what it got: nothing leaves.
async fn fake_panel() -> std::sync::Arc<std::sync::Mutex<Vec<Value>>> {
    let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
    let got = seen.clone();
    let app = axum::Router::new().route(
        "/v1/api/send",
        axum::routing::post(move |body: String| {
            let got = got.clone();
            async move {
                let sent = serde_json::from_str(&body).expect("json");
                got.lock().expect("lock").push(sent);
                r#"{"data":{"message_outbox_ids":[41]},"meta":{"status":true}}"#
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let url = format!("http://{}", listener.local_addr().expect("addr"));
    tokio::spawn(async move { axum::serve(listener, app).await });
    sarbast_party::smsgw_live::set_test_base(Some(url));
    seen
}

#[tokio::test]
async fn a_sign_up_proves_its_number_and_the_shop_answers_by_text() {
    let Some(h) = harness!() else { return };
    let s = Shop::open(h, "inventory").await;
    let panel = fake_panel().await;
    let on = s
        .call("sb_portal.setting.save", json!({"register": "new"}))
        .await;
    let join = on["register_path"].as_str().unwrap().to_string();
    s.call(
        "sb_party.sms.config_save",
        json!({"enabled": true, "provider": "ippanel", "key": "test-key-123456",
               "sender": "+983000505"}),
    )
    .await;
    for key in ["otp", "approved", "rejected"] {
        s.call(
            "sb_party.sms.event_save",
            json!({"key": key, "on": true, "body": "", "pattern": ""}),
        )
        .await;
    }

    for bad in [
        json!({"key": "otp", "on": true, "body": "Welcome to {shop}", "pattern": ""}),
        json!({"key": "otp", "on": true, "body": "", "pattern": "p1", "slots": {"who": "name"}}),
    ] {
        assert_eq!(
            s.refused("sb_party.sms.event_save", bad).await,
            "party.sms_no_code"
        );
    }

    let post = async |mobile: &str, code: &str| {
        let fields = [
            ("name", "New Person".as_bytes()),
            ("mobile", mobile.as_bytes()),
            ("code", code.as_bytes()),
        ];
        let (status, _, body) = s
            .request(Method::POST, &format!("{join}?l=en"), &fields)
            .await;
        (status, body)
    };
    let last_code = || -> String {
        let sent = panel.lock().expect("lock");
        let text = sent.last().expect("a message")["message"]
            .as_str()
            .expect("text");
        text.chars().filter(char::is_ascii_digit).collect()
    };
    let wrong = |code: &str| {
        if code == "000000" { "000001" } else { "000000" }
    };

    let (status, body) = post("09350000002", "").await;
    assert!(
        status == StatusCode::OK && body.contains("Code from the text message"),
        "{body}"
    );
    let code = last_code();
    assert_eq!(code.len(), 6);
    let (_, body) = post("09350000002", "").await;
    assert!(body.contains("just sent"), "{body}");
    assert_eq!(panel.lock().expect("lock").len(), 1);
    let (status, body) = post("09350000002", wrong(&code)).await;
    assert!(
        status == StatusCode::UNPROCESSABLE_ENTITY && body.contains("not right"),
        "{body}"
    );
    let (status, body) = post("09350000002", &code).await;
    assert_eq!(status, StatusCode::SEE_OTHER, "{body}");

    // a number the shop knows looks like any other until it is proven
    let (status, body) = post("09350000001", "").await;
    assert!(
        status == StatusCode::OK
            && body.contains("Code from the text message")
            && !body.contains("already registered"),
        "{body}"
    );
    let (_, body) = post("09350000001", &last_code()).await;
    assert!(body.contains("already registered"), "{body}");

    // a known customer comes in with a code; an unknown number learns nothing before it is proven
    let enter = async |mobile: &str, code: &str| {
        let fields = [
            ("login", "1".as_bytes()),
            ("mobile", mobile.as_bytes()),
            ("code", code.as_bytes()),
        ];
        s.request(Method::POST, &format!("{join}?l=en"), &fields)
            .await
    };
    let (status, _, body) = enter("09350000009", "").await;
    assert!(
        status == StatusCode::OK && body.contains("Code from the text message"),
        "{body}"
    );
    let (_, _, body) = enter("09350000009", &last_code()).await;
    assert!(body.contains("No customer has this number"), "{body}");
    let (status, _, body) = enter("09350000001", "").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, _, body) = enter("09350000001", wrong(&last_code())).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, _, body) = enter("09350000001", &last_code()).await;
    assert_eq!(status, StatusCode::SEE_OTHER, "{body}");

    // codes are not kept where staff read messages
    let log = s.call("sb_party.sms.log", json!({})).await;
    assert_eq!(log["total"], 0, "{log}");

    let list = s.call("sb_portal.registration.list", json!({})).await;
    assert_eq!(list["pending"], 1);
    let out = s
        .call(
            "sb_portal.registration.approve",
            json!({"id": list["items"][0]["id"]}),
        )
        .await;
    assert_eq!(out["message"], true, "{out}");

    let (status, _) = post("09350000003", "").await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = post("09350000003", &last_code()).await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    // with the panel switched off the row is still written, but no text is promised
    let panel_on = |on: bool| json!({"enabled": on, "provider": "ippanel", "sender": "+983000505"});
    s.call("sb_party.sms.config_save", panel_on(false)).await;
    let list = s.call("sb_portal.registration.list", json!({})).await;
    let out = s
        .call(
            "sb_portal.registration.reject",
            json!({"id": list["items"][0]["id"]}),
        )
        .await;
    assert_eq!(out["message"], false, "{out}");

    let log = s.call("sb_party.sms.log", json!({})).await;
    let rows = log["rows"].as_array().expect("rows");
    assert_eq!(rows.len(), 2, "{log}");
    assert_eq!(rows[0]["event"], "rejected");
    assert_eq!(rows[0]["party_id"], "");
    assert_eq!(rows[0]["phone"], "09350000003");
    assert_eq!(rows[1]["event"], "approved");
    assert_eq!(rows[1]["status"], "queued");

    // a code the panel does not take is noted without the code, and cannot be sent again
    s.call("sb_party.sms.config_save", panel_on(true)).await;
    sarbast_party::smsgw_live::set_test_base(Some("http://127.0.0.1:9".into()));
    let (_, body) = post("09350000004", "").await;
    assert!(body.contains("could not be sent"), "{body}");
    let log = s.call("sb_party.sms.log", json!({})).await;
    let row = &log["rows"][0];
    assert_eq!(row["event"], "otp", "{log}");
    assert_eq!(row["status"], "failed");
    assert!(
        row["body"].as_str().expect("body").ends_with("••••••"),
        "{log}"
    );
    assert_eq!(
        s.refused("sb_party.sms.send", json!({"id": row["id"]}))
            .await,
        "party.sms_not_queued"
    );
    sarbast_party::smsgw_live::set_test_base(None);
}
