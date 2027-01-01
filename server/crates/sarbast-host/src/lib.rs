//! Sarbast on one computer, with nothing to install or set up by hand.
//!
//! [`Host::start`] owns three child processes: a private PostgreSQL that listens on this computer
//! only, `sarbast-server serve` (the web app and the API on one address) and `sarbast-server
//! provisioner` (the only one that keeps the owner credential). [`Host::backup`] writes a
//! `pg_dump` archive and checks that it can be read; [`Host::stop`] ends everything in order.
//!
//! Everything lives in one data folder: `pg/` (the database), `files/`, `backups/`, `logs/` and
//! `host.json` (generated passwords and the port; readable by this user only). `phones.json` holds
//! the choice to let phones in ([`Phones`]).

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

pub mod phones;
pub use phones::Phones;

/// Backups kept in `backups/`; older ones made by this program are removed.
pub const KEEP_BACKUPS: usize = 30;
const DB: &str = "sarbast";
const FIRST_PORT: u16 = 8700;
/// How long a second start waits for the first program, which may be on its way out.
const LOCK_LIMIT: Duration = Duration::from_secs(10);
const START_LIMIT: Duration = Duration::from_secs(60);

#[derive(Debug, thiserror::Error)]
pub enum HostError {
    #[error("{what}: {source}")]
    Io {
        what: String,
        source: std::io::Error,
    },
    /// A program ended with an error; `detail` is the end of what it printed.
    #[error("{what} failed: {detail}")]
    Program { what: String, detail: String },
    #[error("the database was made by PostgreSQL {found}, this program carries {expected}")]
    DatabaseVersion { found: String, expected: String },
    #[error("Zmeryar Desktop is already open on this computer")]
    AlreadyRunning,
    #[error("the server did not answer in time; see {log}")]
    NoAnswer { log: String },
}

type Result<T> = std::result::Result<T, HostError>;

fn io(what: impl Into<String>) -> impl FnOnce(std::io::Error) -> HostError {
    let what = what.into();
    move |source| HostError::Io { what, source }
}

/// Where the shipped programs are and where the data goes.
#[derive(Debug, Clone)]
pub struct Layout {
    /// Folder with `initdb`, `pg_ctl`, `psql`, `pg_dump` and `pg_restore`.
    pub pg_bin: PathBuf,
    /// The `sarbast-server` program.
    pub server: PathBuf,
    /// The model files (`server/apps`).
    pub apps: PathBuf,
    /// The folder holding `web/dist` (the server looks for it in its working folder).
    pub web_root: PathBuf,
    /// The data folder; made when missing.
    pub data: PathBuf,
}

#[derive(Serialize, Deserialize, Clone)]
struct Saved {
    super_pw: String,
    owner_pw: String,
    app_pw: String,
    /// The address stays the same between runs: the sign-in and the display settings belong to it.
    port: u16,
    /// The program that last used the data; another one makes a backup before it changes tables.
    #[serde(default)]
    version: String,
    /// Children of the last run, ended first if a crash left them behind.
    #[serde(default)]
    pids: Vec<u32>,
}

/// The running program; dropping it stops the children without a backup.
pub struct Host {
    layout: Layout,
    saved: Saved,
    pg_port: u16,
    children: Vec<Child>,
    stopped: bool,
    phones: Option<Arc<Phones>>,
    /// Held while the program runs; the system lets go of it even after a crash.
    _lock: File,
}

impl Host {
    /// Make the data folder on the first run, start the database, bring its tables up to date and
    /// start the server. Returns once the server answers.
    pub fn start(layout: Layout) -> Result<Self> {
        // a broken installation leaves no half-made data folder behind
        fs::metadata(&layout.server).map_err(io(layout.server.display().to_string()))?;
        for d in ["files", "backups", "logs"] {
            let d = layout.data.join(d);
            fs::create_dir_all(&d).map_err(io(d.display().to_string()))?;
        }
        let lock = lock(&layout.data)?;
        let saved = load_or_create(&layout.data)?;
        for pid in &saved.pids {
            end_leftover(*pid);
        }
        let mut host = Self {
            pg_port: free_port(0)?,
            layout,
            saved,
            children: Vec::new(),
            stopped: false,
            phones: None,
            _lock: lock,
        };
        host.start_database()?;
        host.prepare_database()?;
        let version = env!("CARGO_PKG_VERSION");
        if !host.saved.version.is_empty() && host.saved.version != version {
            host.backup()?;
        }
        host.server(&["migrate"], true, "migrate.log")?
            .wait()
            .map_err(io("migrate"))
            .and_then(|s| {
                if s.success() {
                    Ok(())
                } else {
                    Err(host.log_tail("bringing the tables up to date", "migrate.log"))
                }
            })?;
        host.saved.version = version.into();
        host.saved.port = free_port(host.saved.port)?;
        let serve = host.server(&["serve"], false, "server.log")?;
        host.children.push(serve);
        let provisioner = host.server(&["provisioner"], true, "provisioner.log")?;
        host.children.push(provisioner);
        host.saved.pids = host.children.iter().map(Child::id).collect();
        save(&host.layout.data, &host.saved)?;
        host.wait_until_ready()?;
        host.phones = Some(Arc::new(Phones::new(
            &host.layout.data,
            (Ipv4Addr::LOCALHOST, host.saved.port).into(),
        )));
        Ok(host)
    }

    /// The address the window opens.
    #[must_use]
    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.saved.port)
    }

    /// The door for phones on the shop's network.
    #[must_use]
    pub fn phones(&self) -> Option<Arc<Phones>> {
        self.phones.clone()
    }

    /// Write `backups/sarbast-<time>.dump`, read it back, and drop the oldest beyond
    /// [`KEEP_BACKUPS`]. A failed run leaves no file and no older backup is touched.
    pub fn backup(&self) -> Result<PathBuf> {
        let dir = self.layout.data.join("backups");
        let now = time::OffsetDateTime::now_utc();
        let name = format!(
            "sarbast-{:04}{:02}{:02}-{:02}{:02}{:02}.dump",
            now.year(),
            u8::from(now.month()),
            now.day(),
            now.hour(),
            now.minute(),
            now.second()
        );
        let (part, path) = (dir.join(format!("{name}.part")), dir.join(name));
        let made = self
            .run(
                "the backup",
                self.pg("pg_dump")
                    .args(["-U", "postgres", "-Fc", "-f"])
                    .arg(&part)
                    .arg(DB),
            )
            .and_then(|_| {
                self.run(
                    "reading the backup",
                    self.pg("pg_restore").arg("-l").arg(&part),
                )
            });
        if let Err(e) = made {
            let _ = fs::remove_file(&part);
            return Err(e);
        }
        fs::rename(&part, &path).map_err(io("backup"))?;
        for old in expired(own_backups(&dir)) {
            let _ = fs::remove_file(dir.join(old));
        }
        Ok(path)
    }

    /// Stop the server, then the database (open work is finished or rolled back by it).
    pub fn stop(mut self) -> Result<()> {
        self.shut()
    }

    /// Let go without stopping anything, as a crash would. For tests.
    #[doc(hidden)]
    pub fn abandon(mut self) {
        self.stopped = true;
    }

    fn shut(&mut self) -> Result<()> {
        if self.stopped {
            return Ok(());
        }
        self.stopped = true;
        if let Some(p) = &self.phones {
            p.close();
        }
        for c in &mut self.children {
            let _ = c.kill();
            let _ = c.wait();
        }
        self.saved.pids.clear();
        let _ = save(&self.layout.data, &self.saved);
        self.run(
            "stopping the database",
            self.pg("pg_ctl")
                .arg("-D")
                .arg(self.layout.data.join("pg"))
                .args(["-m", "fast", "-w", "stop"]),
        )
        .map(drop)
    }

    fn start_database(&self) -> Result<()> {
        let pg = self.layout.data.join("pg");
        if pg.join("PG_VERSION").is_file() {
            self.check_version(&pg)?;
            // left running by a crash: its port is not ours to know, so begin again
            let running = quiet(self.pg("pg_ctl").arg("-D").arg(&pg).arg("status"))
                .status()
                .is_ok_and(|s| s.success());
            if running {
                self.run(
                    "stopping the old database",
                    self.pg("pg_ctl")
                        .arg("-D")
                        .arg(&pg)
                        .args(["-m", "fast", "-w", "stop"]),
                )?;
            }
        } else {
            let pw = self.layout.data.join("pw.tmp");
            write_private(&pw, self.saved.super_pw.as_bytes())?;
            let made = self.run(
                "making the database",
                self.pg("initdb")
                    .arg("-D")
                    .arg(&pg)
                    .args(["-U", "postgres", "-E", "UTF8", "--locale=C"])
                    .arg("--auth=scram-sha-256")
                    .arg(format!("--pwfile={}", pw.display())),
            );
            let _ = fs::remove_file(&pw);
            made?;
        }
        let mut options = format!(
            "-p {} -c listen_addresses=127.0.0.1 -c max_locks_per_transaction=1024",
            self.pg_port
        );
        if cfg!(unix) {
            options.push_str(" -c unix_socket_directories=");
        }
        // the output goes to the log: a pipe would stay open for as long as the database runs
        let done = quiet(
            self.pg("pg_ctl")
                .arg("-D")
                .arg(&pg)
                .arg("-l")
                .arg(self.layout.data.join("logs").join("database.log"))
                .args(["-w", "-o", &options, "start"]),
        )
        .status()
        .map_err(io("pg_ctl"))?;
        if done.success() {
            Ok(())
        } else {
            Err(self.log_tail("starting the database", "database.log"))
        }
    }

    fn check_version(&self, pg: &Path) -> Result<()> {
        let found = fs::read_to_string(pg.join("PG_VERSION")).map_err(io("PG_VERSION"))?;
        let found = found.trim().to_string();
        let text = self.run("postgres", self.pg("pg_ctl").arg("--version"))?;
        let expected = text
            .split_whitespace()
            .last()
            .and_then(|v| v.split('.').next())
            .unwrap_or("")
            .to_string();
        if found == expected {
            Ok(())
        } else {
            Err(HostError::DatabaseVersion { found, expected })
        }
    }

    /// The two roles and the database. Safe to repeat; a first run cut short is completed.
    fn prepare_database(&self) -> Result<()> {
        for (role, pw) in [
            ("sotun_owner", &self.saved.owner_pw),
            ("sotun_app", &self.saved.app_pw),
        ] {
            let there = self.sql(
                "postgres",
                &format!("select 1 from pg_roles where rolname='{role}'"),
            )?;
            let verb = if there.trim() == "1" {
                "alter"
            } else {
                "create"
            };
            self.sql(
                "postgres",
                &format!("{verb} role {role} with login nobypassrls password '{pw}'"),
            )?;
        }
        let there = self.sql(
            "postgres",
            &format!("select 1 from pg_database where datname='{DB}'"),
        )?;
        if there.trim() != "1" {
            self.sql(
                "postgres",
                &format!("create database {DB} owner sotun_owner"),
            )?;
        }
        self.sql(
            DB,
            &format!(
                "revoke all on database {DB} from public; \
                 grant connect on database {DB} to sotun_app; \
                 revoke create on schema public from public"
            ),
        )
        .map(drop)
    }

    /// Run SQL as the superuser. The text goes through stdin, never the command line, which other
    /// programs on this computer can read.
    fn sql(&self, db: &str, sql: &str) -> Result<String> {
        let what = "a database command";
        let mut child = self
            .pg("psql")
            .args([
                "-X",
                "-q",
                "-tA",
                "-v",
                "ON_ERROR_STOP=1",
                "-U",
                "postgres",
                "-d",
                db,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(io("psql"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(sql.as_bytes()).map_err(io("psql"))?;
        }
        finish(what, child.wait_with_output().map_err(io("psql"))?)
    }

    fn pg(&self, program: &str) -> Command {
        let mut c = command(&self.layout.pg_bin.join(exe(program)));
        c.env("PGHOST", "127.0.0.1")
            .env("PGPORT", self.pg_port.to_string())
            .env("PGPASSWORD", &self.saved.super_pw)
            .env_remove("PGDATA")
            .env_remove("PGDATABASE");
        c
    }

    fn run(&self, what: &str, c: &mut Command) -> Result<String> {
        finish(what, c.stdin(Stdio::null()).output().map_err(io(what))?)
    }

    fn server(&self, args: &[&str], owner: bool, log: &str) -> Result<Child> {
        let log = File::create(self.layout.data.join("logs").join(log)).map_err(io(log))?;
        let url = |role: &str, pw: &str| {
            format!("postgres://{role}:{pw}@127.0.0.1:{}/{DB}", self.pg_port)
        };
        let mut c = command(&self.layout.server);
        c.args(args)
            .current_dir(&self.layout.web_root)
            .env("SOTUN_DATABASE_URL", url("sotun_app", &self.saved.app_pw))
            .env("SOTUN_BIND", format!("127.0.0.1:{}", self.saved.port))
            .env("SOTUN_PUBLIC_URL", self.url())
            .env("SOTUN_APPS_DIR", &self.layout.apps)
            .env("SOTUN_DATA_DIR", self.layout.data.join("files"))
            // the server may offer a second backup folder only on the owner's own computer
            .env("SARBAST_DESKTOP", "1")
            // only this computer reaches the server; the door for phones adds the phone's address
            .env("SOTUN_TRUST_PROXY", "1")
            .env_remove("SOTUN_SERVE_WITH_OWNER")
            .env_remove("SOTUN_OWNER_DATABASE_URL")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(log);
        if owner {
            c.env(
                "SOTUN_OWNER_DATABASE_URL",
                url("sotun_owner", &self.saved.owner_pw),
            );
        }
        c.spawn().map_err(io("sarbast-server"))
    }

    fn wait_until_ready(&mut self) -> Result<()> {
        let end = Instant::now() + START_LIMIT;
        while Instant::now() < end {
            if answers(self.saved.port) {
                return Ok(());
            }
            // a server that already ended will not answer later
            if self
                .children
                .iter_mut()
                .any(|c| matches!(c.try_wait(), Ok(Some(_))))
            {
                break;
            }
            std::thread::sleep(Duration::from_millis(150));
        }
        Err(HostError::NoAnswer {
            log: self
                .layout
                .data
                .join("logs")
                .join("server.log")
                .display()
                .to_string(),
        })
    }

    fn log_tail(&self, what: &str, log: &str) -> HostError {
        let text = fs::read(self.layout.data.join("logs").join(log)).unwrap_or_default();
        HostError::Program {
            what: what.into(),
            detail: tail(&text),
        }
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        if let Err(e) = self.shut() {
            tracing::warn!(error = %e, "could not stop cleanly");
        }
    }
}

fn exe(name: &str) -> String {
    format!("{name}{}", std::env::consts::EXE_SUFFIX)
}

/// A command that opens no console window of its own on Windows.
fn command(program: &Path) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}

fn quiet(c: &mut Command) -> &mut Command {
    c.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
}

fn tail(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let lines: Vec<&str> = text.trim().lines().collect();
    lines[lines.len().saturating_sub(8)..].join("\n")
}

fn finish(what: &str, out: std::process::Output) -> Result<String> {
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    Err(HostError::Program {
        what: what.into(),
        detail: tail(&out.stderr),
    })
}

/// `wanted` when it is free, else the next free one after it (`0` = any).
fn free_port(wanted: u16) -> Result<u16> {
    let last = if wanted == 0 {
        0
    } else {
        wanted.saturating_add(50)
    };
    let mut error = None;
    for p in wanted..=last {
        match TcpListener::bind((Ipv4Addr::LOCALHOST, p)).and_then(|l| l.local_addr()) {
            Ok(a) => return Ok(a.port()),
            Err(e) => error = Some(e),
        }
    }
    Err(io("no free port")(error.unwrap_or_else(|| {
        std::io::Error::from(std::io::ErrorKind::AddrInUse)
    })))
}

fn answers(port: u16) -> bool {
    let to = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let wait = Duration::from_secs(2);
    let Ok(mut s) = TcpStream::connect_timeout(&to, wait) else {
        return false;
    };
    let _ = s.set_read_timeout(Some(wait));
    let ask = "GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
    let mut head = [0u8; 12];
    s.write_all(ask.as_bytes()).is_ok() && s.read_exact(&mut head).is_ok() && &head[9..] == b"200"
}

fn secret() -> Result<String> {
    let mut b = [0u8; 24];
    getrandom::fill(&mut b)
        .map_err(|e| io("random numbers")(std::io::Error::other(e.to_string())))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// One program per data folder: a second one would end the first one's children.
fn lock(data: &Path) -> Result<File> {
    let f = File::create(data.join("host.lock")).map_err(io("host.lock"))?;
    let end = Instant::now() + LOCK_LIMIT;
    loop {
        match f.try_lock() {
            Ok(()) => return Ok(f),
            Err(fs::TryLockError::Error(e)) => return Err(io("host.lock")(e)),
            Err(fs::TryLockError::WouldBlock) if Instant::now() >= end => {
                return Err(HostError::AlreadyRunning);
            }
            Err(fs::TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(200)),
        }
    }
}

fn load_or_create(data: &Path) -> Result<Saved> {
    let path = data.join("host.json");
    match fs::read(&path) {
        // never replaced when unreadable: new passwords would lock the existing database
        Ok(b) => serde_json::from_slice(&b)
            .map_err(|e| io(path.display().to_string())(std::io::Error::other(e))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let s = Saved {
                super_pw: secret()?,
                owner_pw: secret()?,
                app_pw: secret()?,
                port: FIRST_PORT,
                version: String::new(),
                pids: Vec::new(),
            };
            save(data, &s)?;
            Ok(s)
        }
        Err(e) => Err(io(path.display().to_string())(e)),
    }
}

fn save(data: &Path, s: &Saved) -> Result<()> {
    let (tmp, path) = (data.join("host.json.tmp"), data.join("host.json"));
    let text =
        serde_json::to_vec_pretty(s).map_err(|e| io("host.json")(std::io::Error::other(e)))?;
    write_private(&tmp, &text)?;
    fs::rename(&tmp, &path).map_err(io("host.json"))
}

/// Write a file only this user can read (on Windows the profile folder already is private).
fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    let _ = fs::remove_file(path);
    let mut o = OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path)
        .and_then(|mut f| f.write_all(bytes).and_then(|()| f.sync_all()))
        .map_err(io(path.display().to_string()))
}

/// End a server left behind by a crash. The number may belong to another program by now, so the
/// name is checked too.
fn end_leftover(pid: u32) {
    let pid = pid.to_string();
    if cfg!(windows) {
        let _ = quiet(command(Path::new("taskkill")).args([
            "/F",
            "/PID",
            &pid,
            "/FI",
            "IMAGENAME eq sarbast-server.exe",
        ]))
        .status();
        return;
    }
    let name = command(Path::new("ps"))
        .args(["-o", "comm=", "-p", &pid])
        .output();
    if name.is_ok_and(|o| o.stdout.starts_with(b"sarbast-server")) {
        let _ = quiet(command(Path::new("kill")).arg(&pid)).status();
    }
}

/// The backups this program made, oldest first (the name holds the time).
fn own_backups(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| {
            n.strip_prefix("sarbast-")
                .and_then(|n| n.strip_suffix(".dump"))
                .is_some_and(|n| {
                    n.len() == 15 && n.bytes().all(|b| b.is_ascii_digit() || b == b'-')
                })
        })
        .collect();
    v.sort();
    v
}

fn expired(mut names: Vec<String>) -> Vec<String> {
    names.truncate(names.len().saturating_sub(KEEP_BACKUPS));
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_oldest_own_backups_expire() {
        let names: Vec<String> = (0..KEEP_BACKUPS + 2)
            .map(|i| format!("sarbast-20260101-{i:06}.dump"))
            .collect();
        assert_eq!(expired(names.clone()), names[..2]);
        assert!(expired(names[..3].to_vec()).is_empty());
        let dir = tempfile::tempdir().expect("dir");
        for n in ["sarbast-20260101-000000.dump", "sarbast-mine.dump", "x.txt"] {
            fs::write(dir.path().join(n), "x").expect("write");
        }
        assert_eq!(own_backups(dir.path()), ["sarbast-20260101-000000.dump"]);
    }

    #[test]
    fn a_taken_port_moves_to_the_next_one() {
        let held = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("bind");
        let p = held.local_addr().expect("addr").port();
        if p < u16::MAX - 50 {
            assert!(free_port(p).expect("next") > p);
        }
    }

    #[test]
    fn an_unreadable_settings_file_is_not_replaced() {
        let dir = tempfile::tempdir().expect("dir");
        fs::write(dir.path().join("host.json"), "broken").expect("write");
        assert!(load_or_create(dir.path()).is_err());
        assert_eq!(
            fs::read(dir.path().join("host.json")).expect("read"),
            b"broken"
        );
    }
}
