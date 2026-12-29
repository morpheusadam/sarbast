//! The company's logo, signature and stamp: small images kept as checked data URLs, one row each.

use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::util::invalid;
use sarbast_posting::st;

pub const KINDS: [&str; 3] = ["logo", "signature", "stamp"];
/// Largest stored image; the app scales a picture down well below this before sending it.
pub const MAX_BYTES: usize = 400 * 1024;

/// A data URL rebuilt from the bytes: a real PNG, JPEG or WebP (no SVG), metadata removed.
pub fn clean(data_url: &str) -> Result<String> {
    let bad = || invalid("data", "a PNG, JPEG or WebP picture is needed");
    let (mime, b64) = data_url
        .strip_prefix("data:")
        .and_then(|s| s.split_once(";base64,"))
        .ok_or_else(bad)?;
    if b64.len() > MAX_BYTES / 3 * 4 + 8 {
        return Err(invalid("data", "the picture is larger than 400 KB"));
    }
    let bytes = B64.decode(b64).map_err(|_| bad())?;
    if bytes.len() > MAX_BYTES {
        return Err(invalid("data", "the picture is larger than 400 KB"));
    }
    let real = match mime {
        "image/png" => bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]),
        "image/jpeg" => bytes.starts_with(&[0xFF, 0xD8, 0xFF]),
        "image/webp" => bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        _ => false,
    };
    if !real {
        return Err(bad());
    }
    let bytes = crate::exif::strip(mime, &bytes);
    Ok(format!("data:{mime};base64,{}", B64.encode(bytes)))
}

/// `sb_setup.art.get`: the three pictures, "" for one that is not set.
pub async fn get(ctx: &Ctx) -> Result<Value> {
    let mut out: Map<String, Value> = KINDS.iter().map(|k| ((*k).into(), json!(""))).collect();
    for r in st::list(ctx, "setup", "company_art", None, &[], 3).await? {
        if let Some(kind) = st::str_of(&r, "kind") {
            out.insert(kind.into(), json!(st::str_of(&r, "data").unwrap_or("")));
        }
    }
    Ok(Value::Object(out))
}

/// `sb_setup.art.save`: set one picture, or remove it with an empty `data`.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let kind = input["kind"].as_str().unwrap_or("");
    if !KINDS.contains(&kind) {
        return Err(invalid("kind", "`kind` must be logo, signature or stamp"));
    }
    let data = match input["data"].as_str() {
        Some("") => String::new(),
        Some(d) => clean(d)?,
        None => return Err(invalid("data", "the picture is needed")),
    };
    let fields = st::rec(json!({ "data": data }));
    match st::find_one(ctx, "setup", "company_art", json!({ "kind": kind })).await? {
        Some(r) => {
            let (id, v) = (st::id_of(&r)?, st::version_of(&r));
            st::update(ctx, "setup", "company_art", id, v, &fields, &[]).await?;
        }
        None => {
            let mut all = st::rec(json!({ "kind": kind }));
            all.extend(fields);
            st::create(ctx, "setup", "company_art", &all, &[]).await?;
        }
    }
    Ok(json!({ "ok": true }))
}
