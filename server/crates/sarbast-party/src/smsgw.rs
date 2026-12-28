//! SMS provider seam for club notices (G3). Only a fake provider exists: it records messages in
//! memory and never touches the network; a real gateway would implement `SmsProvider` later.
use async_trait::async_trait;
use sotun_types::Result;
use std::sync::{Mutex, OnceLock};

/// One message a provider accepted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SentSms {
    pub receipt: String,
    pub to: String,
    pub body: String,
}

/// A way to send one text message; returns the provider's receipt id.
#[async_trait]
pub trait SmsProvider: Send + Sync {
    fn name(&self) -> &'static str;
    async fn send(&self, to: &str, body: &str) -> Result<String>;
}

/// Records every message in memory; used by tests and by the default build.
#[derive(Default)]
pub struct FakeSms {
    sent: Mutex<Vec<SentSms>>,
}

impl FakeSms {
    pub fn sent(&self) -> Vec<SentSms> {
        self.sent.lock().map(|g| g.clone()).unwrap_or_default()
    }
}

#[async_trait]
impl SmsProvider for FakeSms {
    fn name(&self) -> &'static str {
        "fake"
    }
    async fn send(&self, to: &str, body: &str) -> Result<String> {
        let receipt = format!("fake-{}", uuid::Uuid::now_v7());
        if let Ok(mut g) = self.sent.lock() {
            g.push(SentSms {
                receipt: receipt.clone(),
                to: to.to_string(),
                body: body.to_string(),
            });
        }
        Ok(receipt)
    }
}

/// The provider club notices go through: always the fake one for now.
pub fn provider() -> &'static FakeSms {
    static P: OnceLock<FakeSms> = OnceLock::new();
    P.get_or_init(FakeSms::default)
}

/// Send a club notice to a party's phone and keep it in the message log; best effort.
pub async fn notify(ctx: &sotun_kernel::Ctx, party: uuid::Uuid, body: &str) -> Result<()> {
    use sarbast_posting::st;
    let p = st::get(ctx, "party", "party", party).await?;
    let Some(phone) = st::str_of(&p, "phone").filter(|s| !s.trim().is_empty()) else {
        return Ok(());
    };
    provider().send(phone, body).await?;
    let record = st::rec(serde_json::json!({
        "party": party.to_string(),
        "phone": phone,
        "body": body,
        "status": "sent",
        "sent_on": crate::util::today(ctx).await?,
    }));
    st::create(ctx, "party", "sms", &record, &[]).await?;
    Ok(())
}
