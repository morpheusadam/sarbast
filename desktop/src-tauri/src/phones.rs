//! Settings > Devices on this computer: let the shop's phones in, show the code that pairs one, and
//! take access back. The rules are in `sarbast_host::phones`.

use std::net::Ipv4Addr;

use sarbast_host::{Phones, phones::Status};
use serde::Serialize;
use tauri::State;

use crate::local::Local;

#[derive(Serialize)]
pub struct Link {
    url: String,
    /// The same link as a QR picture (SVG).
    picture: String,
}

fn with<T>(
    local: &Local,
    f: impl FnOnce(&Phones) -> Result<T, sarbast_host::HostError>,
) -> Result<T, String> {
    let phones = local.phones().ok_or("not running")?;
    f(phones).map_err(|e| {
        tracing::error!(error = %e, "phones");
        e.to_string()
    })
}

#[tauri::command]
pub fn phones_status(local: State<'_, Local>) -> Result<Status, String> {
    with(&local, |p| Ok(p.status()))
}

#[tauri::command]
pub fn phones_set(local: State<'_, Local>, on: bool) -> Result<Status, String> {
    with(&local, |p| p.set(on).map(|()| p.status()))
}

#[tauri::command]
pub fn phones_link(local: State<'_, Local>, address: Ipv4Addr) -> Result<Link, String> {
    with(&local, |p| {
        p.link(address).map(|(url, picture)| Link { url, picture })
    })
}

#[tauri::command]
pub fn phones_forget(local: State<'_, Local>, id: String) -> Result<Status, String> {
    with(&local, |p| p.forget(&id).map(|()| p.status()))
}
