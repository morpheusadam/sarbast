//! `sb_excel.export.run` / `sb_excel.export.list`: build the foldered export and store the baseline.

use std::collections::HashMap;
use std::io::Write as _;

use base64::Engine as _;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sotun_kernel::Ctx;
use sotun_mcp::AppCatalog;
use sotun_model::{FieldType, ModelDef};
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use sarbast_posting::errors::Code;
use sarbast_posting::st;

use crate::fmt;
use crate::profile::{self, Mode};
use crate::xlsx::{self, Cell, Column, Kind, Spec};

const SCHEMA_VERSION: i64 = 1;
const MAX_SHEET_ROWS: usize = 1_000_000;
const LOCALES: [&str; 6] = ["fa", "en", "ar", "ckb", "tr", "fr"];

fn banner(locale: &str) -> &'static str {
    match locale {
        "fa" => "فقط خواندنی: این فایل سند ثبت‌شده است و تغییر آن در ژمیریار دسکتاپ اعمال نمی‌شود.",
        "ar" => "للقراءة فقط: هذا الملف يخص مستندات مرحلة ولا تُطبَّق التعديلات.",
        "ckb" => "تەنها خوێندنەوە: ئەم فایلە بەڵگەی تۆمارکراوە و گۆڕانکاری جێبەجێ ناکرێت.",
        "tr" => "Salt okunur: kayitli belgeler, degisiklikler Zmeryar Desktop'a uygulanmaz.",
        "fr" => {
            "Lecture seule : documents comptabilises, les modifications ne sont pas appliquees."
        }
        _ => "Read only: posted records. Changes made here are not applied in Zmeryar Desktop.",
    }
}

pub(crate) fn sha_hex(b: &[u8]) -> String {
    Sha256::digest(b)
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect()
}

fn b64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}

fn json_str(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// Target label cache for reference fields.
pub(crate) struct Labels {
    pub(crate) cache: HashMap<(String, String, String), String>,
}

impl Labels {
    pub(crate) async fn load(
        &mut self,
        ctx: &Ctx,
        cat: &AppCatalog,
        app: &str,
        model: &str,
        id: &str,
    ) -> String {
        let key = (app.to_string(), model.to_string(), id.to_string());
        if let Some(v) = self.cache.get(&key) {
            return v.clone();
        }
        let display = cat
            .0
            .iter()
            .find(|a| a.app == app)
            .and_then(|a| a.models.get(model))
            .and_then(|m| m.display.clone());
        let mut out = id.to_string();
        if let Ok(uid) = Uuid::parse_str(id)
            && let Ok(r) = st::get(ctx, app, model, uid).await
        {
            let mut tries: Vec<&str> = Vec::new();
            if let Some(d) = display.as_deref() {
                tries.push(d);
            }
            tries.extend(["name", "code", "number", "title"]);
            for t in tries {
                if let Some(s) = r.get(t).and_then(Value::as_str)
                    && !s.is_empty()
                {
                    out = s.to_string();
                    break;
                }
            }
        }
        self.cache.insert(key, out.clone());
        out
    }
}

pub(crate) struct ColPlan {
    pub(crate) key: String,
    pub(crate) ty: Option<FieldType>,
    pub(crate) to: Option<(String, String)>,
    pub(crate) scale: u8,
    pub(crate) minor: bool,
}

/// Fields only the gold trade fills; a shop's workbooks leave them out.
const GOLD_FIELDS: [&str; 3] = ["default_metal", "debt_limit_grams", "show_karat"];

pub(crate) fn plan_columns(
    def: &ModelDef,
    locale: &str,
    unit_scale: u8,
) -> (Vec<Column>, Vec<ColPlan>) {
    let mut cols = vec![
        Column {
            key: "_id".into(),
            header: "_id".into(),
            kind: Kind::Text,
            hidden: true,
            width: 8.0,
            choices: vec![],
        },
        Column {
            key: "_ver".into(),
            header: "_ver".into(),
            kind: Kind::Int,
            hidden: true,
            width: 6.0,
            choices: vec![],
        },
    ];
    let mut plans = vec![
        ColPlan {
            key: "_id".into(),
            ty: None,
            to: None,
            scale: 0,
            minor: false,
        },
        ColPlan {
            key: "_ver".into(),
            ty: None,
            to: None,
            scale: 0,
            minor: false,
        },
    ];
    for (key, f) in &def.fields {
        if !f.is_stored() || profile::excluded(key) {
            continue;
        }
        if matches!(f.ty, FieldType::Json | FieldType::File) {
            continue;
        }
        let minor = key.ends_with("_minor");
        let scale = f.effective_scale();
        let kind = match f.ty {
            FieldType::Int if minor => Kind::Money(unit_scale),
            FieldType::Int => Kind::Int,
            FieldType::Decimal => Kind::Dec(scale),
            FieldType::Money => Kind::Money(scale),
            FieldType::Date => Kind::Date,
            FieldType::Datetime => Kind::DateTime,
            FieldType::Bool => Kind::Bool,
            _ => Kind::Text,
        };
        let to = f.to.as_deref().and_then(|t| {
            t.split_once('.')
                .map(|(a, m)| (a.to_string(), m.to_string()))
        });
        let header = f
            .label
            .as_ref()
            .map(|l| l.get(locale).to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| key.clone());
        cols.push(Column {
            key: key.clone(),
            header,
            kind,
            hidden: false,
            width: match f.ty {
                FieldType::Text => 40.0,
                FieldType::Money | FieldType::Decimal => 16.0,
                _ => 20.0,
            },
            choices: if f.ty == FieldType::Enum {
                f.values.clone()
            } else {
                vec![]
            },
        });
        plans.push(ColPlan {
            key: key.clone(),
            ty: Some(f.ty),
            to,
            scale: if minor { unit_scale } else { scale },
            minor,
        });
    }
    (cols, plans)
}

pub(crate) async fn cell_for(
    ctx: &Ctx,
    cat: &AppCatalog,
    labels: &mut Labels,
    p: &ColPlan,
    v: &Value,
    jalali: bool,
) -> Cell {
    if v.is_null() {
        return Cell::Empty;
    }
    match p.ty {
        Some(FieldType::Int) if p.minor => fmt::minor_to_num(v, p.scale)
            .map(Cell::Num)
            .unwrap_or_else(|| Cell::Text(json_str(v))),
        Some(FieldType::Int) => v
            .as_i64()
            .map(|n| Cell::Num(n as f64))
            .unwrap_or_else(|| Cell::Text(json_str(v))),
        Some(FieldType::Decimal | FieldType::Money) => fmt::parse_decimal(v)
            .and_then(|d| rust_decimal::prelude::ToPrimitive::to_f64(&d))
            .map(Cell::Num)
            .unwrap_or_else(|| Cell::Text(json_str(v))),
        Some(FieldType::Bool) => v.as_bool().map(Cell::Bool).unwrap_or(Cell::Empty),
        Some(FieldType::Date) => fmt::date_cell(&json_str(v), jalali),
        Some(FieldType::Datetime) => fmt::datetime_cell(&json_str(v), jalali),
        Some(FieldType::Ref) => {
            let id = json_str(v);
            match &p.to {
                Some((a, m)) => Cell::Text(labels.load(ctx, cat, a, m, &id).await),
                None => Cell::Text(id),
            }
        }
        _ => {
            let s = json_str(v);
            if s.is_empty() {
                Cell::Empty
            } else {
                Cell::Text(s)
            }
        }
    }
}

fn year_of(r: &Record) -> String {
    r.get("date")
        .and_then(Value::as_str)
        .and_then(|s| s.get(0..4))
        .unwrap_or("0000")
        .to_string()
}

/// Split the rows of one model into workbook parts: `(file suffix, rows)`.
fn parts(
    rows: Vec<Record>,
    mode: Mode,
    has_date: bool,
    split: usize,
) -> Vec<(String, Vec<Record>)> {
    if mode == Mode::Ro && has_date && rows.len() > split {
        let mut by: std::collections::BTreeMap<String, Vec<Record>> = Default::default();
        for r in rows {
            by.entry(year_of(&r)).or_default().push(r);
        }
        return by.into_iter().map(|(y, v)| (format!("-{y}"), v)).collect();
    }
    if rows.len() > MAX_SHEET_ROWS {
        return rows
            .chunks(MAX_SHEET_ROWS)
            .enumerate()
            .map(|(i, c)| (format!("-{}", i + 1), c.to_vec()))
            .collect();
    }
    vec![(String::new(), rows)]
}

pub(crate) fn vals_hash(vals: &serde_json::Map<String, Value>) -> String {
    let mut keys: Vec<&String> = vals.keys().collect();
    keys.sort();
    let mut s = String::new();
    for k in keys {
        s.push_str(&format!("{k}={}\n", vals[k]));
    }
    sha_hex(s.as_bytes())
}

/// `sb_excel.export.run`.
pub async fn run(ctx: &Ctx, input: &Value) -> Result<Value> {
    let get_s = |k: &str| input.get(k).and_then(Value::as_str);
    let locale = get_s("locale")
        .filter(|l| LOCALES.contains(l))
        .unwrap_or("en");
    let as_zip = get_s("as").unwrap_or("zip") == "zip";
    let split = input
        .get("split_rows")
        .and_then(Value::as_u64)
        .unwrap_or(50_000) as usize;
    let only: Vec<String> = input
        .get("models")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let device = get_s("device_id").unwrap_or("").to_string();

    let cat = ctx.resource::<AppCatalog>()?;
    let settings = sarbast_setup::settings::get(ctx).await?;
    let company = settings
        .pointer("/company/name")
        .and_then(Value::as_str)
        .unwrap_or("");
    let calendar = get_s("calendar")
        .or_else(|| {
            settings
                .pointer("/profile/calendar")
                .and_then(Value::as_str)
        })
        .unwrap_or("gregorian")
        .to_string();
    let jalali = calendar == "jalali";
    let rtl = matches!(locale, "fa" | "ckb" | "ar");
    let base = sarbast_ledger::util::base_unit(ctx).await?;
    let unit_scale = st::find_one(ctx, "ledger", "unit", json!({ "code": base }))
        .await?
        .and_then(|u| st::int_of(&u, "scale"))
        .unwrap_or(2)
        .clamp(0, 8) as u8;

    let prior = st::list_all(ctx, "excel", "xs_workbook", None, &[]).await?;
    let mut prior_by: HashMap<(String, String), (String, i64)> = HashMap::new();
    for p in &prior {
        let k = (
            st::str_of(p, "model").unwrap_or("").to_string(),
            st::str_of(p, "rel_path").unwrap_or("").to_string(),
        );
        let g = st::int_of(p, "generation").unwrap_or(1);
        let wid = st::str_of(p, "workbook_id").unwrap_or("").to_string();
        let e = prior_by.entry(k).or_insert((wid.clone(), g));
        if g > e.1 {
            *e = (wid, g);
        }
    }

    let export_key = Uuid::now_v7().to_string();
    let exported_at = time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default();
    let root = format!("Zmeryar-Excel/{}", fmt::slug(company));
    let mut labels = Labels {
        cache: HashMap::new(),
    };

    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut file_meta: Vec<Value> = Vec::new();
    let mut wb_records: Vec<Record> = Vec::new();
    let mut base_rows: Vec<Record> = Vec::new();
    let mut skipped: Vec<Value> = Vec::new();
    let mut total_rows = 0usize;

    // A shop gets no gold workbooks, empty or not.
    let shop = sarbast_posting::modules::edition_profile(ctx).await? == "inventory";
    for entry in profile::PROFILE {
        if shop && entry.app == "gold" {
            continue;
        }
        let key = format!("{}.{}", entry.app, entry.model);
        if !only.is_empty() && !only.contains(&key) {
            continue;
        }
        let Some(def) = cat
            .0
            .iter()
            .find(|a| a.app == entry.app)
            .and_then(|a| a.models.get(entry.model))
        else {
            skipped.push(json!({ "model": key, "reason": "not installed" }));
            continue;
        };
        let mut rows = st::list_all(ctx, entry.app, entry.model, None, &[]).await?;
        if rows.is_empty() {
            skipped.push(json!({ "model": key, "reason": "no rows" }));
            continue;
        }
        rows.sort_by(|a, b| {
            st::str_of(a, "id")
                .unwrap_or("")
                .cmp(st::str_of(b, "id").unwrap_or(""))
        });
        let (mut cols, mut plans) = plan_columns(def, locale, unit_scale);
        if shop {
            cols.retain(|c| !GOLD_FIELDS.contains(&c.key.as_str()));
            plans.retain(|p| !GOLD_FIELDS.contains(&p.key.as_str()));
        }
        let has_date = def.fields.contains_key("date");
        for (suffix, chunk) in parts(rows, entry.mode, has_date, split) {
            let rel = format!("{}/{}{}.xlsx", entry.folder, entry.stem, suffix);
            let (workbook_id, generation) = match prior_by.get(&(key.clone(), rel.clone())) {
                Some((id, g)) => (id.clone(), g + 1),
                None => (Uuid::now_v7().to_string(), 1),
            };
            let mut sheet_rows: Vec<Vec<Cell>> = Vec::with_capacity(chunk.len());
            for r in &chunk {
                let mut line = Vec::with_capacity(plans.len());
                for p in &plans {
                    let cell = match p.key.as_str() {
                        "_id" => Cell::Text(st::str_of(r, "id").unwrap_or("").to_string()),
                        "_ver" => Cell::Num(st::version_of(r) as f64),
                        k => {
                            let v = r.get(k).cloned().unwrap_or(Value::Null);
                            cell_for(ctx, &cat, &mut labels, p, &v, jalali).await
                        }
                    };
                    line.push(cell);
                }
                sheet_rows.push(line);
            }
            let mut meta = vec![
                ("workbook_id".to_string(), workbook_id.clone()),
                (
                    "tenant_id".to_string(),
                    ctx.principal
                        .tenant_id
                        .map(|t| t.to_string())
                        .unwrap_or_default(),
                ),
                ("export_id".to_string(), export_key.clone()),
                ("model".to_string(), key.clone()),
                ("schema_version".to_string(), SCHEMA_VERSION.to_string()),
                ("generation".to_string(), generation.to_string()),
                ("exported_at".to_string(), exported_at.clone()),
                ("unit_scale".to_string(), unit_scale.to_string()),
                ("locale".to_string(), locale.to_string()),
                ("calendar".to_string(), calendar.clone()),
                ("mode".to_string(), entry.mode.as_str().to_string()),
            ];
            meta.sort_by(|a, b| a.0.cmp(&b.0));
            let spec = Spec {
                name: format!("{}_{}", entry.model, entry.stem.replace('-', "_")),
                rtl,
                protect: entry.mode == Mode::Ro,
                banner: banner(locale).to_string(),
                columns: cols.clone(),
                rows: sheet_rows,
                meta,
            };
            let bytes = xlsx::build(&spec).map_err(|e| Code::Validation.with(&e, &[]))?;
            let path = format!("{root}/{rel}");
            let n = chunk.len();
            total_rows += n;
            let sha = sha_hex(&bytes);
            if entry.mode != Mode::Ro {
                for r in &chunk {
                    let mut vals = serde_json::Map::new();
                    for p in plans.iter().skip(2) {
                        vals.insert(p.key.clone(), r.get(&p.key).cloned().unwrap_or(Value::Null));
                    }
                    let h = vals_hash(&vals);
                    base_rows.push(st::rec(json!({
                        "workbook_id": workbook_id,
                        "generation": generation,
                        "record_id": st::str_of(r, "id").unwrap_or(""),
                        "base_ver": st::version_of(r),
                        "base_vals": Value::Object(vals),
                        "vals_hash": h,
                    })));
                }
            }
            wb_records.push(st::rec(json!({
                "workbook_id": workbook_id,
                "export_key": export_key,
                "model": key,
                "rel_path": rel,
                "schema_version": SCHEMA_VERSION,
                "generation": generation,
                "state": "exported",
                "mode": entry.mode.as_str(),
                "unit_scale": unit_scale,
                "sha256": sha,
                "row_count": n,
            })));
            file_meta.push(json!({
                "path": path, "rel_path": rel, "model": key, "mode": entry.mode.as_str(),
                "workbook_id": workbook_id, "generation": generation,
                "rows": n, "bytes": bytes.len(), "sha256": sha,
            }));
            files.push((path, bytes));
        }
    }
    if files.is_empty() {
        return Err(Code::Validation.with("nothing to export: no rows in any model", &[]));
    }

    // Baseline first, workbook rows next, the export row last (it is the commit marker).
    for r in &base_rows {
        st::create(ctx, "excel", "xs_base_row", r, &[]).await?;
    }
    for r in &wb_records {
        st::create(ctx, "excel", "xs_workbook", r, &[]).await?;
    }
    let manifest = json!({
        "export_id": export_key, "exported_at": exported_at, "schema_version": SCHEMA_VERSION,
        "locale": locale, "calendar": calendar, "unit_scale": unit_scale,
        "tenant_id": ctx.principal.tenant_id.map(|t| t.to_string()),
        "files": file_meta,
    });
    st::create(
        ctx,
        "excel",
        "xs_export",
        &st::rec(json!({
            "export_key": export_key, "device_id": device, "exported_at": exported_at,
            "locale": locale, "calendar": calendar, "unit_scale": unit_scale,
            "schema_version": SCHEMA_VERSION, "file_count": files.len(), "row_count": total_rows,
            "manifest": manifest,
        })),
        &[],
    )
    .await?;

    let readme = format!(
        "Zmeryar Desktop Excel folder\nExport: {export_key}\nExported at: {exported_at}\n\
         Edit the workbooks marked rw/ins; files marked ro are read-only copies.\n\
         Do not delete the hidden _id and _ver columns or the hidden _sb sheet.\n"
    );
    let manifest_text = serde_json::to_string_pretty(&manifest).unwrap_or_default();
    let mut out = json!({
        "export_id": export_key, "folder": root, "files": file_meta, "skipped": skipped,
        "manifest": manifest, "readme": readme, "rows": total_rows,
        "file_count": files.len(), "unit_scale": unit_scale,
    });
    if as_zip {
        let zip = zip_all(&root, &readme, &manifest_text, &files)
            .map_err(|e| Code::Validation.with(&e, &[]))?;
        out["zip_name"] = json!(format!("{}.zip", root.replace('/', "-")));
        out["zip_b64"] = json!(b64(&zip));
    } else {
        for (i, (_, bytes)) in files.iter().enumerate() {
            out["files"][i]["b64"] = json!(b64(bytes));
        }
        out["manifest_text"] = json!(manifest_text);
    }
    Ok(out)
}

fn zip_all(
    root: &str,
    readme: &str,
    manifest: &str,
    files: &[(String, Vec<u8>)],
) -> std::result::Result<Vec<u8>, String> {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut put = |name: &str, data: &[u8]| -> std::result::Result<(), String> {
        z.start_file(name, opts).map_err(|e| e.to_string())?;
        z.write_all(data).map_err(|e| e.to_string())
    };
    put(&format!("{root}/_README.txt"), readme.as_bytes())?;
    put(&format!("{root}/_Manifest.json"), manifest.as_bytes())?;
    for (p, b) in files {
        put(p, b)?;
    }
    Ok(z.finish().map_err(|e| e.to_string())?.into_inner())
}

/// `sb_excel.export.list`: recent exports with their workbooks.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let mut ex = st::list_all(ctx, "excel", "xs_export", None, &[]).await?;
    ex.sort_by(|a, b| {
        st::str_of(b, "exported_at")
            .unwrap_or("")
            .cmp(st::str_of(a, "exported_at").unwrap_or(""))
    });
    ex.truncate(50);
    let wbs = st::list_all(ctx, "excel", "xs_workbook", None, &[]).await?;
    let items: Vec<Value> = ex
        .iter()
        .map(|e| {
            let k = st::str_of(e, "export_key").unwrap_or("");
            let w: Vec<Value> = wbs
                .iter()
                .filter(|w| st::str_of(w, "export_key") == Some(k))
                .map(|w| Value::Object(w.clone()))
                .collect();
            json!({ "export": Value::Object(e.clone()), "workbooks": w })
        })
        .collect();
    Ok(json!({ "exports": items }))
}
