//! The whole one-computer program: first start, a backup that goes back in, a restart on the same
//! data, a start after a crash, and a clean stop.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::Command;

use sarbast_host::{Host, HostError, Layout};

/// The folder of PostgreSQL 18 programs, or None where only another version is installed.
fn pg_bin() -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .chain([PathBuf::from("/usr/lib/postgresql/18/bin")])
        .find(|d| {
            Command::new(d.join("initdb"))
                .arg("--version")
                .output()
                .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains(" 18."))
        })
}

fn get(url: &str, path: &str) -> String {
    let host = url.strip_prefix("http://").expect("http");
    let mut s = TcpStream::connect(host).expect("connect");
    write!(
        s,
        "GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"
    )
    .expect("ask");
    let mut out = String::new();
    s.read_to_string(&mut out).expect("answer");
    out
}

#[test]
fn starts_from_nothing_restarts_and_leaves_a_backup_that_restores() {
    let Some(pg_bin) = pg_bin() else {
        eprintln!("skipped: PostgreSQL 18 programs are not installed here");
        return;
    };
    let dir = tempfile::tempdir().expect("dir");
    let web = dir.path().join("program/web/dist");
    std::fs::create_dir_all(&web).expect("web");
    std::fs::write(web.join("index.html"), "<title>Sarbast</title>").expect("page");
    let layout = Layout {
        pg_bin: pg_bin.clone(),
        server: PathBuf::from(env!("CARGO_BIN_EXE_sarbast-server")),
        apps: Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps"),
        web_root: dir.path().join("program"),
        // a user name with a space is common on Windows
        data: dir.path().join("my data"),
    };

    let host = Host::start(layout.clone()).expect("first start");
    let url = host.url();
    assert!(get(&url, "/healthz").contains("200 OK"));
    assert!(get(&url, "/").contains("<title>Sarbast</title>"));
    let dump = host.backup().expect("backup");

    // the backup goes back into an empty database next to the live one
    let saved: serde_json::Value =
        serde_json::from_slice(&std::fs::read(layout.data.join("host.json")).expect("settings"))
            .expect("json");
    let pid = std::fs::read_to_string(layout.data.join("pg/postmaster.pid")).expect("pid");
    let port = pid.lines().nth(3).expect("port").to_string();
    let pg = |program: &str, args: &[&str]| {
        let o = Command::new(pg_bin.join(program))
            .args(["-h", "127.0.0.1", "-p", &port, "-U", "postgres"])
            .args(args)
            .env("PGPASSWORD", saved["super_pw"].as_str().expect("password"))
            .output()
            .expect("run");
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        String::from_utf8_lossy(&o.stdout).trim().to_string()
    };
    let make = "create database back owner sotun_owner";
    pg("psql", &["-d", "postgres", "-c", make]);
    let file = dump.to_str().expect("path");
    pg("pg_restore", &["--exit-on-error", "-d", "back", file]);
    let tables = "select count(*) from pg_class where relkind = 'r'";
    let count = |db: &str| pg("psql", &["-d", db, "-tAc", tables]);
    assert_eq!(count("back"), count("sarbast"));
    // and over the live one while the server runs, as docs/deployment.md says
    pg(
        "psql",
        &["-d", "sarbast", "-c", "create table stray (id int)"],
    );
    let over = [
        "--clean",
        "--if-exists",
        "--exit-on-error",
        "-d",
        "sarbast",
        file,
    ];
    pg("pg_restore", &over);
    assert!(get(&url, "/healthz").contains("200 OK"));
    pg("psql", &["-d", "sarbast", "-c", "drop table stray"]);
    assert_eq!(count("back"), count("sarbast"));

    host.stop().expect("stop");
    assert!(
        TcpStream::connect(url.trim_start_matches("http://")).is_err(),
        "nothing listens after a stop"
    );

    let again = Host::start(layout.clone()).expect("second start");
    assert_eq!(
        again.url(),
        url,
        "the address stays, so the sign-in does too"
    );
    // a crash: the children stay behind and the next start clears them
    assert!(matches!(
        Host::start(layout.clone()),
        Err(HostError::AlreadyRunning)
    ));
    again.abandon();
    let after = Host::start(layout.clone()).expect("start after a crash");
    assert_eq!(after.url(), url);
    after.stop().expect("stop");

    // another version of the program saves the data before it touches the tables
    let settings = layout.data.join("host.json");
    let text = std::fs::read_to_string(&settings).expect("settings");
    let mut old: serde_json::Value = serde_json::from_str(&text).expect("json");
    old["version"] = "0.0.1".into();
    std::fs::write(&settings, old.to_string()).expect("settings");
    let backups = || {
        std::fs::read_dir(layout.data.join("backups"))
            .expect("backups")
            .count()
    };
    let before = backups();
    let newer = Host::start(layout.clone()).expect("start as a newer version");
    assert_eq!(backups(), before + 1);
    newer.stop().expect("stop");

    // a database of another PostgreSQL is refused, never touched
    std::fs::write(layout.data.join("pg/PG_VERSION"), "17\n").expect("version");
    assert!(matches!(
        Host::start(layout),
        Err(HostError::DatabaseVersion { .. })
    ));
}
