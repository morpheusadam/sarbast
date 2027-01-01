//! The shop's own phones and tablets on the shop's network: off until the person at this computer
//! switches it on.
//!
//! The server itself keeps listening on this computer only. This door stands in front of it:
//! encrypted (a certificate made here), for private network addresses only, and shut to every
//! browser that has not been paired. Pairing is a one-time code shown on this computer's screen; a
//! paired browser keeps a secret of its own, which can be taken back at any time. Whoever comes in
//! still signs in with their own name and password.

use std::collections::HashMap;
use std::convert::Infallible;
use std::fs;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use http_body_util::{Either, Full};
use hyper::body::{Bytes, Incoming};
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::service::service_fn;
use hyper::{Request, Response, StatusCode, Uri};
use hyper_util::client::legacy::{Client, connect::HttpConnector};
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use tokio::net::TcpListener;
use tokio::sync::{Semaphore, watch};
use tokio_rustls::TlsAcceptor;
use tokio_rustls::rustls::{self, pki_types::PrivatePkcs8KeyDer};

use crate::{Result, io, secret, write_private};

const FIRST_PORT: u16 = 8743;
const COOKIE: &str = "__Host-sarbast_phone";
const PAIR_PATH: &str = "/pair/";
const CODE_LIFE: Duration = Duration::from_secs(10 * 60);
const HANDSHAKE_LIMIT: Duration = Duration::from_secs(10);
const MAX_CONNECTIONS: usize = 128;
/// One device must not take every place; a browser opens about six.
const MAX_PER_ADDRESS: usize = 16;
const MAX_PHONES: usize = 50;
/// Phones refuse certificates that last longer than 825 days.
const CERT_DAYS: i64 = 800;

type Body = Either<Incoming, Full<Bytes>>;

/// A paired browser. Only the hash of its secret is kept.
#[derive(Serialize, Deserialize, Clone)]
struct Phone {
    id: String,
    name: String,
    /// Seconds since 1970.
    added: i64,
    hash: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct Saved {
    on: bool,
    port: u16,
    phones: Vec<Phone>,
    #[serde(default)]
    cert: Option<Cert>,
}

#[derive(Serialize, Deserialize, Clone)]
struct Cert {
    der: Vec<u8>,
    key: Vec<u8>,
    addresses: Vec<Ipv4Addr>,
    made: i64,
}

#[derive(Debug, Serialize)]
pub struct Status {
    pub on: bool,
    pub port: u16,
    /// This computer's addresses on private networks.
    pub addresses: Vec<Ipv4Addr>,
    pub phones: Vec<PhoneRow>,
}

#[derive(Debug, Serialize)]
pub struct PhoneRow {
    pub id: String,
    pub name: String,
    pub added: i64,
}

struct Shared {
    file: PathBuf,
    /// Where the server listens on this computer.
    upstream: SocketAddr,
    saved: Mutex<Saved>,
    codes: Mutex<HashMap<String, Instant>>,
    tls: Mutex<Option<TlsAcceptor>>,
    /// Told when a phone is removed: every open connection ends, and the others come back by
    /// themselves.
    cut: watch::Sender<()>,
    /// The file is there but could not be read; writing now would lose the paired phones.
    unread: bool,
}

type Upstream = Client<HttpConnector, Incoming>;

/// The door. Dropping it closes it.
pub struct Phones {
    shared: Arc<Shared>,
    /// With the port it really listens on.
    open: Mutex<Option<(tokio::runtime::Runtime, u16)>>,
}

impl Phones {
    /// Reads `phones.json` in the data folder and opens the door when it was left open. Trouble here
    /// never keeps the program from starting: the door stays shut and the log says why.
    pub(crate) fn new(data: &Path, upstream: SocketAddr) -> Self {
        let file = data.join("phones.json");
        let mut unread = false;
        let saved: Saved = match fs::read(&file) {
            Ok(b) => serde_json::from_slice(&b).unwrap_or_else(|e| {
                tracing::error!(error = %e, "phones.json cannot be read; phones pair again");
                Saved::default()
            }),
            Err(e) => {
                unread = e.kind() != std::io::ErrorKind::NotFound;
                if unread {
                    tracing::error!(error = %e, "phones.json cannot be opened");
                }
                Saved::default()
            }
        };
        let on = saved.on;
        let phones = Self {
            shared: Arc::new(Shared {
                file,
                upstream,
                saved: Mutex::new(saved),
                codes: Mutex::default(),
                tls: Mutex::default(),
                cut: watch::channel(()).0,
                unread,
            }),
            open: Mutex::new(None),
        };
        if on && let Err(e) = phones.open() {
            tracing::error!(error = %e, "phones cannot connect");
        }
        phones
    }

    #[must_use]
    pub fn status(&self) -> Status {
        let port = self.port();
        let saved = lock(&self.shared.saved);
        Status {
            on: port.is_some(),
            port: port.unwrap_or(saved.port),
            addresses: addresses(),
            phones: saved
                .phones
                .iter()
                .map(|p| PhoneRow {
                    id: p.id.clone(),
                    name: p.name.clone(),
                    added: p.added,
                })
                .collect(),
        }
    }

    fn port(&self) -> Option<u16> {
        lock(&self.open).as_ref().map(|o| o.1)
    }

    /// Open or close the door; the choice is kept for the next start.
    pub fn set(&self, on: bool) -> Result<()> {
        if on {
            self.open()?;
        } else {
            self.close();
        }
        self.shared.change(|s| s.on = on)
    }

    /// A link that pairs one phone, once, within ten minutes, and the same link as a QR picture
    /// (SVG). A new link ends the one before it.
    pub fn link(&self, address: Ipv4Addr) -> Result<(String, String)> {
        let code = secret()?;
        let port = self
            .port()
            .ok_or_else(|| io("phones are not let in")(std::io::ErrorKind::NotConnected.into()))?;
        // a new address needs a new certificate, which phones ask about again: only when it is used
        self.shared.certify(Some(address))?;
        let url = format!("https://{address}:{port}{PAIR_PATH}{code}");
        let picture = qrcode::QrCode::new(&url)
            .map_err(|e| io("the QR picture")(std::io::Error::other(e)))?
            .render::<qrcode::render::svg::Color<'_>>()
            .min_dimensions(240, 240)
            .build();
        let mut codes = lock(&self.shared.codes);
        codes.clear();
        codes.insert(hash(&code), Instant::now() + CODE_LIFE);
        Ok((url, picture))
    }

    /// Take one phone's access back.
    pub fn forget(&self, id: &str) -> Result<()> {
        self.shared.change(|s| s.phones.retain(|p| p.id != id))?;
        self.shared.cut.send_replace(());
        Ok(())
    }

    fn open(&self) -> Result<()> {
        let mut open = lock(&self.open);
        if open.is_some() {
            return Ok(());
        }
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .map_err(io("the door for phones"))?;
        self.shared.certify(None)?;
        let kept = lock(&self.shared.saved).port;
        let wanted = if kept == 0 { FIRST_PORT } else { kept };
        let listener = runtime.block_on(listen(wanted))?;
        let port = listener
            .local_addr()
            .map_err(io("the door for phones"))?
            .port();
        // a port taken today may be free tomorrow, and the phones know the first one
        if kept == 0 {
            self.shared.change(|s| s.port = port)?;
        }
        runtime.spawn(serve(listener, Arc::clone(&self.shared)));
        *open = Some((runtime, port));
        Ok(())
    }

    pub(crate) fn close(&self) {
        lock(&self.shared.codes).clear();
        if let Some((r, _)) = lock(&self.open).take() {
            r.shutdown_background();
        }
    }
}

impl Drop for Phones {
    fn drop(&mut self) {
        self.close();
    }
}

impl Shared {
    fn change(&self, f: impl FnOnce(&mut Saved)) -> Result<()> {
        if self.unread {
            return Err(io("phones.json")(
                std::io::ErrorKind::PermissionDenied.into(),
            ));
        }
        let mut saved = lock(&self.saved);
        let mut next = saved.clone();
        f(&mut next);
        let text = serde_json::to_vec_pretty(&next)
            .map_err(|e| io("phones.json")(std::io::Error::other(e)))?;
        let tmp = self.file.with_extension("json.tmp");
        write_private(&tmp, &text)?;
        fs::rename(&tmp, &self.file).map_err(io("phones.json"))?;
        *saved = next;
        Ok(())
    }

    /// The certificate stays the same as long as it is valid and names the `needed` address, so
    /// phones ask about it only once.
    fn certify(&self, needed: Option<Ipv4Addr>) -> Result<()> {
        let odd = |e: Box<dyn std::error::Error + Send + Sync>| {
            io("the certificate")(std::io::Error::other(e))
        };
        let now = now();
        let kept = lock(&self.saved).cert.clone();
        let cert = match kept {
            Some(c)
                if now < c.made + (CERT_DAYS - 30) * 86_400
                    && needed.is_none_or(|a| c.addresses.contains(&a)) =>
            {
                c
            }
            _ => {
                let mut here = addresses();
                here.extend(needed.filter(|a| !here.contains(a)));
                let key = rcgen::KeyPair::generate().map_err(|e| odd(e.into()))?;
                let mut p = rcgen::CertificateParams::new(
                    here.iter().map(ToString::to_string).collect::<Vec<_>>(),
                )
                .map_err(|e| odd(e.into()))?;
                p.distinguished_name
                    .push(rcgen::DnType::CommonName, "Zmeryar Desktop");
                p.not_before = OffsetDateTime::now_utc() - time::Duration::days(1);
                p.not_after = p.not_before + time::Duration::days(CERT_DAYS);
                p.extended_key_usages = vec![rcgen::ExtendedKeyUsagePurpose::ServerAuth];
                let made = p.self_signed(&key).map_err(|e| odd(e.into()))?;
                let c = Cert {
                    der: made.der().to_vec(),
                    key: key.serialize_der(),
                    addresses: here,
                    made: now,
                };
                self.change(|s| s.cert = Some(c.clone()))?;
                c
            }
        };
        // deprecated only for lacking post-quantum keys; the other provider needs a C toolchain
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .map_err(|e| odd(e.into()))?
            .with_no_client_auth()
            .with_single_cert(
                vec![cert.der.into()],
                PrivatePkcs8KeyDer::from(cert.key).into(),
            )
            .map_err(|e| odd(e.into()))?;
        *lock(&self.tls) = Some(TlsAcceptor::from(Arc::new(config)));
        Ok(())
    }

    fn knows(&self, headers: &HeaderMap) -> bool {
        let Some(key) = cookie(headers) else {
            return false;
        };
        let hash = hash(key);
        lock(&self.saved).phones.iter().any(|p| p.hash == hash)
    }

    async fn answer(
        &self,
        client: &Upstream,
        peer: IpAddr,
        mut req: Request<Incoming>,
    ) -> Response<Body> {
        if let Some(code) = req.uri().path().strip_prefix(PAIR_PATH) {
            return self.pair(code, req.headers());
        }
        if !self.knows(req.headers()) {
            return page(StatusCode::FORBIDDEN, NOT_PAIRED);
        }
        // the page of another site may not use this phone's access
        let host = req.headers().get(header::HOST).cloned();
        let host = host.as_ref().and_then(|h| h.to_str().ok()).unwrap_or("");
        if let Some(origin) = req.headers().get(header::ORIGIN)
            && origin.as_bytes() != format!("https://{host}").as_bytes()
        {
            return page(StatusCode::FORBIDDEN, NOT_PAIRED);
        }
        let path = req.uri().path_and_query().map_or("/", |p| p.as_str());
        let Ok(uri) = format!("http://{}{path}", self.upstream).parse::<Uri>() else {
            return page(StatusCode::BAD_REQUEST, NO_ANSWER);
        };
        *req.uri_mut() = uri;
        *req.version_mut() = hyper::Version::HTTP_11;
        let h = req.headers_mut();
        drop_hop_headers(h);
        for name in [
            "forwarded",
            "x-forwarded-host",
            "x-forwarded-proto",
            "x-real-ip",
        ] {
            h.remove(name);
        }
        // the server counts wrong passwords per address, so it is told the phone's own
        let own = |s: String| HeaderValue::from_str(&s).unwrap_or(HeaderValue::from_static(""));
        h.insert("x-forwarded-for", own(peer.to_string()));
        h.insert(header::HOST, own(self.upstream.to_string()));
        if h.contains_key(header::ORIGIN) {
            h.insert(header::ORIGIN, own(format!("http://{}", self.upstream)));
        }
        without_our_cookie(h);
        match client.request(req).await {
            Ok(mut res) => {
                drop_hop_headers(res.headers_mut());
                secure_cookies(res.headers_mut());
                res.map(Either::Left)
            }
            Err(e) => {
                tracing::warn!(error = %e, "the server did not answer a phone");
                page(StatusCode::BAD_GATEWAY, NO_ANSWER)
            }
        }
    }

    fn pair(&self, code: &str, headers: &HeaderMap) -> Response<Body> {
        if self.knows(headers) {
            return home(None);
        }
        let fits = lock(&self.codes)
            .remove(&hash(code))
            .is_some_and(|end| Instant::now() < end);
        if !fits {
            return page(StatusCode::FORBIDDEN, NOT_PAIRED);
        }
        let (Ok(key), Ok(id)) = (secret(), secret()) else {
            return page(StatusCode::INTERNAL_SERVER_ERROR, NO_ANSWER);
        };
        let agent = headers
            .get(header::USER_AGENT)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let phone = Phone {
            id: id[..16].to_string(),
            name: device(agent).to_string(),
            added: now(),
            hash: hash(&key),
        };
        let kept = self.change(|s| {
            s.phones.push(phone);
            let extra = s.phones.len().saturating_sub(MAX_PHONES);
            s.phones.drain(..extra);
        });
        if let Err(e) = kept {
            tracing::error!(error = %e, "could not keep the new phone");
            return page(StatusCode::INTERNAL_SERVER_ERROR, NO_ANSWER);
        }
        home(Some(&key))
    }
}

async fn listen(wanted: u16) -> Result<TcpListener> {
    // switched off and on again: the old door may need a moment to let go
    for _ in 0..10 {
        if let Ok(l) = TcpListener::bind((Ipv4Addr::UNSPECIFIED, wanted)).await {
            return Ok(l);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let mut error = None;
    for p in wanted..=wanted.saturating_add(50) {
        match TcpListener::bind((Ipv4Addr::UNSPECIFIED, p)).await {
            Ok(l) => return Ok(l),
            Err(e) => error = Some(e),
        }
    }
    Err(io("no free port for phones")(error.unwrap_or_else(|| {
        std::io::Error::from(std::io::ErrorKind::AddrInUse)
    })))
}

async fn serve(listener: TcpListener, shared: Arc<Shared>) {
    let room = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    let mut guests: HashMap<Ipv4Addr, Arc<Semaphore>> = HashMap::new();
    let client: Upstream = Client::builder(TokioExecutor::new()).build_http();
    loop {
        let (stream, peer) = match listener.accept().await {
            Ok(a) => a,
            Err(e) => {
                tracing::warn!(error = %e, "a phone could not connect");
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            }
        };
        let IpAddr::V4(ip) = peer.ip() else { continue };
        if !near(ip) {
            continue;
        }
        guests.retain(|_, s| s.available_permits() < MAX_PER_ADDRESS);
        let own = guests
            .entry(ip)
            .or_insert_with(|| Arc::new(Semaphore::new(MAX_PER_ADDRESS)));
        let (Ok(own), Ok(place)) = (
            Arc::clone(own).try_acquire_owned(),
            Arc::clone(&room).try_acquire_owned(),
        ) else {
            continue;
        };
        let Some(tls) = lock(&shared.tls).clone() else {
            continue;
        };
        let (shared, client) = (Arc::clone(&shared), client.clone());
        tokio::spawn(async move {
            let _places = (own, place);
            let mut cut = shared.cut.subscribe();
            let Ok(Ok(stream)) = tokio::time::timeout(HANDSHAKE_LIMIT, tls.accept(stream)).await
            else {
                return;
            };
            let service = service_fn(|req| {
                let (shared, client) = (Arc::clone(&shared), client.clone());
                async move { Ok::<_, Infallible>(shared.answer(&client, ip.into(), req).await) }
            });
            let talk = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(Duration::from_secs(60))
                .serve_connection(TokioIo::new(stream), service);
            tokio::select! {
                _ = talk => {}
                _ = cut.changed() => {}
            }
        });
    }
}

/// Addresses that only the shop's own network (or this computer) can have.
fn near(ip: Ipv4Addr) -> bool {
    ip.is_private() || ip.is_loopback() || ip.is_link_local()
}

fn addresses() -> Vec<Ipv4Addr> {
    let mut all: Vec<Ipv4Addr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            IpAddr::V4(ip) if ip.is_private() => Some(ip),
            _ => None,
        })
        .collect();
    // home and shop routers hand out 192.168.x.x; virtual networks mostly use the others
    all.sort_by_key(|a| (a.octets()[0] != 192, *a));
    all.dedup();
    all
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn now() -> i64 {
    OffsetDateTime::now_utc().unix_timestamp()
}

fn hash(s: &str) -> String {
    Sha256::digest(s.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn cookies(headers: &HeaderMap) -> impl Iterator<Item = &str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .map(str::trim)
}

fn cookie(headers: &HeaderMap) -> Option<&str> {
    cookies(headers).find_map(|c| c.strip_prefix(COOKIE)?.strip_prefix('='))
}

/// The phone's secret is for this door only.
fn without_our_cookie(headers: &mut HeaderMap) {
    let rest: Vec<&str> = cookies(headers)
        .filter(|c| !c.starts_with(COOKIE))
        .collect();
    let rest = HeaderValue::from_str(&rest.join("; "));
    headers.remove(header::COOKIE);
    if let Ok(v) = rest
        && !v.is_empty()
    {
        headers.insert(header::COOKIE, v);
    }
}

/// The server speaks plain HTTP to this computer, so it cannot mark its cookies itself.
fn secure_cookies(headers: &mut HeaderMap) {
    let all: Vec<HeaderValue> = headers
        .get_all(header::SET_COOKIE)
        .iter()
        .cloned()
        .collect();
    headers.remove(header::SET_COOKIE);
    for v in all {
        let marked = match v.to_str() {
            Ok(s) if !s.to_ascii_lowercase().contains("; secure") => {
                HeaderValue::from_str(&format!("{s}; Secure")).unwrap_or(v)
            }
            _ => v,
        };
        headers.append(header::SET_COOKIE, marked);
    }
}

fn drop_hop_headers(headers: &mut HeaderMap) {
    const HOP: [HeaderName; 5] = [
        header::CONNECTION,
        header::TRANSFER_ENCODING,
        header::UPGRADE,
        header::TE,
        header::TRAILER,
    ];
    for h in HOP {
        headers.remove(h);
    }
    headers.remove("keep-alive");
}

fn device(agent: &str) -> &'static str {
    ["iPhone", "iPad", "Android", "Windows", "Macintosh", "Linux"]
        .into_iter()
        .find(|n| agent.contains(n))
        .unwrap_or("Browser")
}

/// Shown before the app's own language is known, so in the three first languages.
const NOT_PAIRED: &str = "<p>This phone is not connected to Zmeryar Desktop. On the shop's computer open Settings, Devices, and scan a new code.</p>\
<p dir=rtl lang=fa>این گوشی به ژمیریار دسکتاپ وصل نیست. در کامپیوتر مغازه «تنظیمات» و سپس «دستگاه‌ها» را باز کنید و کد تازه را اسکن کنید.</p>\
<p dir=rtl lang=ckb>ئەم مۆبایلە بە ژمیریار دێسکتۆپەوە نەبەستراوە. لە کۆمپیوتەری دوکانەکە «ڕێکخستنەکان» و پاشان «ئامێرەکان» بکەرەوە و کۆدێکی نوێ سکان بکە.</p>";
const NO_ANSWER: &str = "<p>Zmeryar Desktop does not answer. Try again in a moment.</p>\
<p dir=rtl lang=fa>ژمیریار دسکتاپ پاسخ نمی‌دهد. کمی بعد دوباره امتحان کنید.</p>\
<p dir=rtl lang=ckb>ژمیریار دێسکتۆپ وەڵام ناداتەوە. دوای کەمێک دووبارە هەوڵ بدەرەوە.</p>";

fn page(status: StatusCode, text: &'static str) -> Response<Body> {
    let html = format!(
        "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\">\
         <title>Zmeryar Desktop</title><body style=\"font:1.1rem/1.7 system-ui;margin:2rem auto;max-width:30rem;padding:0 1rem\">{text}"
    );
    let mut r = Response::new(Either::Right(Full::new(Bytes::from(html))));
    *r.status_mut() = status;
    let h = r.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    // a stranger does not get to hold a place
    h.insert(header::CONNECTION, HeaderValue::from_static("close"));
    r
}

fn home(key: Option<&str>) -> Response<Body> {
    let mut r = Response::new(Either::Right(Full::default()));
    *r.status_mut() = StatusCode::SEE_OTHER;
    let h = r.headers_mut();
    h.insert(header::LOCATION, HeaderValue::from_static("/"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    if let Some(key) = key
        && let Ok(v) = HeaderValue::from_str(&format!(
            "{COOKIE}={key}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax"
        ))
    {
        h.insert(header::SET_COOKIE, v);
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::process::Command;

    /// A server that answers with the request it got and sets a cookie.
    fn mirror() -> SocketAddr {
        let l = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let at = l.local_addr().unwrap();
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                let mut b = [0; 4096];
                let n = s.read(&mut b).unwrap();
                let _ = write!(
                    s,
                    "HTTP/1.1 200 OK\r\nset-cookie: s=1; HttpOnly\r\nconnection: close\r\ncontent-length: {n}\r\n\r\n"
                );
                let _ = s.write_all(&b[..n]);
            }
        });
        at
    }

    fn curl(url: &str, args: &[&str]) -> String {
        let o = Command::new("curl")
            .args(["-ski", "--noproxy", "*", "--max-time", "20", url])
            .args(args)
            .output()
            .unwrap();
        String::from_utf8_lossy(&o.stdout).to_lowercase()
    }

    #[test]
    fn only_a_paired_phone_gets_through() {
        let dir = tempfile::tempdir().unwrap();
        let upstream = mirror();
        let phones = Phones::new(dir.path(), upstream);
        assert!(!phones.status().on, "off until somebody switches it on");
        phones.set(true).unwrap();
        let base = format!("https://127.0.0.1:{}", phones.status().port);

        assert!(curl(&base, &[]).starts_with("http/1.1 403"));
        assert!(curl(&format!("{base}/pair/guess"), &[]).starts_with("http/1.1 403"));

        let (old, _) = phones.link(Ipv4Addr::LOCALHOST).unwrap();
        let (link, picture) = phones.link(Ipv4Addr::LOCALHOST).unwrap();
        assert!(picture.contains("<svg"));
        assert!(
            curl(&old, &[]).starts_with("http/1.1 403"),
            "a new link ends the old one"
        );
        let paired = curl(&link, &["-A", "Mozilla/5.0 (Linux; Android 15)"]);
        assert!(paired.starts_with("http/1.1 303"), "{paired}");
        assert!(
            curl(&link, &[]).starts_with("http/1.1 403"),
            "a link works once"
        );
        let start = paired.find("__host-").unwrap();
        let key = paired[start..].split(';').next().unwrap();
        let key = format!("cookie: a=b; {}", key.replace("__host-", "__Host-"));

        let seen = curl(
            &format!("{base}/x?y=1"),
            &[
                "-H",
                &key,
                "-H",
                "X-Forwarded-For: 8.8.8.8",
                "-H",
                &format!("Origin: {base}"),
            ],
        );
        assert!(seen.starts_with("http/1.1 200"), "{seen}");
        assert!(seen.contains("get /x?y=1 http/1.1"), "{seen}");
        assert!(seen.contains("x-forwarded-for: 127.0.0.1") && !seen.contains("8.8.8.8"));
        assert!(seen.contains(&format!("origin: http://{upstream}")));
        assert!(
            seen.contains("cookie: a=b\r\n"),
            "the phone's secret stays here: {seen}"
        );
        assert!(seen.contains("set-cookie: s=1; httponly; secure"));
        let other = curl(&base, &["-H", &key, "-H", "Origin: https://other.example"]);
        assert!(other.starts_with("http/1.1 403"));

        // a new start keeps the door, the port and the phone
        let port = phones.status().port;
        drop(phones);
        let phones = Phones::new(dir.path(), upstream);
        let now = phones.status();
        assert!(now.on && now.port == port);
        assert_eq!(now.phones[0].name, "Android");
        assert!(curl(&base, &["-H", &key]).starts_with("http/1.1 200"));

        phones.forget(&now.phones[0].id).unwrap();
        assert!(curl(&base, &["-H", &key]).starts_with("http/1.1 403"));
        phones.set(false).unwrap();
        assert_eq!(curl(&base, &[]), "", "closed");
    }

    #[test]
    fn one_device_cannot_take_every_place_and_a_removed_phone_is_cut_off() {
        let dir = tempfile::tempdir().unwrap();
        let phones = Phones::new(dir.path(), mirror());
        phones.set(true).unwrap();
        let port = phones.status().port;
        let mut held: Vec<_> = (0..MAX_PER_ADDRESS)
            .map(|_| std::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap())
            .collect();
        let base = format!("https://127.0.0.1:{port}");
        assert_eq!(curl(&base, &[]), "", "no seventeenth place");
        held.clear();
        std::thread::sleep(Duration::from_millis(300));
        assert!(curl(&base, &[]).contains("connection: close"));

        // an address the certificate does not name yet gets one that does
        let before = lock(&phones.shared.saved).cert.clone().unwrap().der;
        let other = "192.168.77.7".parse().unwrap();
        phones.link(other).unwrap();
        let after = lock(&phones.shared.saved).cert.clone().unwrap();
        assert!(after.der != before && after.addresses.contains(&other));
        phones.link(other).unwrap();
        assert_eq!(
            lock(&phones.shared.saved).cert.clone().unwrap().der,
            after.der
        );

        let cut = phones.shared.cut.subscribe();
        phones.forget("x").unwrap();
        assert!(cut.has_changed().unwrap());
    }

    #[test]
    fn only_private_addresses_are_near() {
        for a in ["192.168.1.7", "10.0.0.2", "172.20.1.1", "127.0.0.1"] {
            assert!(near(a.parse().unwrap()), "{a}");
        }
        for a in ["8.8.8.8", "172.32.0.1", "100.64.0.1"] {
            assert!(!near(a.parse().unwrap()), "{a}");
        }
    }
}
