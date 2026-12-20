//! API keys: OS keychain first, then the server environment. A key is never written to a log, an
//! export, an audit row, the database or the vault.
//!
//! - [`KeyStore`]: the keychain seam (`KeychainStore` behind the `keychain` feature, a
//!   [`MemoryKeyStore`] for tests).
//! - [`EnvKeys`]: `<NAME>_API_KEY`, or `<NAME>_API_KEY_FILE` pointing at a file with the key
//!   (Docker/systemd secrets). Read-only.
//! - [`Keys`]: both layered; the keychain wins, the environment is the fallback.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::Serialize;

use crate::presets::preset;
use crate::secret::Secret;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum KeySource {
    Keychain,
    Env,
}

#[derive(Debug, thiserror::Error)]
pub enum KeyError {
    /// There is no usable keychain here (headless server, no Secret Service). Use the environment.
    #[error("the OS keychain is not available: {0}")]
    Unavailable(String),
}

/// A store of one key per (scope, provider). `scope` is the tenant id.
pub trait KeyStore: Send + Sync {
    fn get(&self, scope: &str, provider: &str) -> Result<Option<Secret>, KeyError>;
    fn set(&self, scope: &str, provider: &str, key: &str) -> Result<(), KeyError>;
    fn delete(&self, scope: &str, provider: &str) -> Result<(), KeyError>;
}

/// In-memory store (tests, the mock server). Not persisted.
#[derive(Default)]
pub struct MemoryKeyStore {
    map: Mutex<HashMap<String, String>>,
}

impl MemoryKeyStore {
    pub fn new() -> Self {
        Self::default()
    }
}

fn slot(scope: &str, provider: &str) -> String {
    format!("{scope}:{provider}")
}

impl KeyStore for MemoryKeyStore {
    fn get(&self, scope: &str, provider: &str) -> Result<Option<Secret>, KeyError> {
        let m = self.map.lock().expect("key lock");
        Ok(m.get(&slot(scope, provider))
            .map(|k| Secret::new(k.clone())))
    }
    fn set(&self, scope: &str, provider: &str, key: &str) -> Result<(), KeyError> {
        let mut m = self.map.lock().expect("key lock");
        m.insert(slot(scope, provider), key.to_string());
        Ok(())
    }
    fn delete(&self, scope: &str, provider: &str) -> Result<(), KeyError> {
        let mut m = self.map.lock().expect("key lock");
        m.remove(&slot(scope, provider));
        Ok(())
    }
}

/// The OS keychain (Secret Service, macOS Keychain, Windows Credential Manager).
#[cfg(feature = "keychain")]
pub struct KeychainStore;

#[cfg(feature = "keychain")]
impl KeychainStore {
    const SERVICE: &'static str = "sarbast-ai";

    fn entry(scope: &str, provider: &str) -> Result<keyring::Entry, KeyError> {
        keyring::Entry::new(Self::SERVICE, &slot(scope, provider))
            .map_err(|e| KeyError::Unavailable(e.to_string()))
    }
}

#[cfg(feature = "keychain")]
impl KeyStore for KeychainStore {
    fn get(&self, scope: &str, provider: &str) -> Result<Option<Secret>, KeyError> {
        match Self::entry(scope, provider)?.get_password() {
            Ok(k) => Ok(Some(Secret::new(k))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(KeyError::Unavailable(e.to_string())),
        }
    }
    fn set(&self, scope: &str, provider: &str, key: &str) -> Result<(), KeyError> {
        Self::entry(scope, provider)?
            .set_password(key)
            .map_err(|e| KeyError::Unavailable(e.to_string()))
    }
    fn delete(&self, scope: &str, provider: &str) -> Result<(), KeyError> {
        match Self::entry(scope, provider)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(KeyError::Unavailable(e.to_string())),
        }
    }
}

type Lookup = Arc<dyn Fn(&str) -> Option<String> + Send + Sync>;

/// `<NAME>_API_KEY` / `<NAME>_API_KEY_FILE` from the server environment.
#[derive(Clone)]
pub struct EnvKeys {
    lookup: Lookup,
}

impl EnvKeys {
    pub fn process() -> Self {
        Self::with_lookup(|name| std::env::var(name).ok())
    }

    pub fn with_lookup(f: impl Fn(&str) -> Option<String> + Send + Sync + 'static) -> Self {
        Self {
            lookup: Arc::new(f),
        }
    }

    /// `name` is the preset's `env` (for example `GEMINI`).
    pub fn get(&self, name: &str) -> Option<Secret> {
        let direct = (self.lookup)(&format!("{name}_API_KEY"))
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        if let Some(k) = direct {
            return Some(Secret::new(k));
        }
        let path = (self.lookup)(&format!("{name}_API_KEY_FILE"))?;
        let text = std::fs::read_to_string(path.trim()).ok()?;
        let k = text.trim();
        (!k.is_empty()).then(|| Secret::new(k))
    }
}

/// Keychain first, environment as fallback.
#[derive(Clone)]
pub struct Keys {
    store: Arc<dyn KeyStore>,
    env: EnvKeys,
}

impl Keys {
    pub fn new(store: Arc<dyn KeyStore>, env: EnvKeys) -> Self {
        Self { store, env }
    }

    /// The production setup: the OS keychain (when built with it) plus the process environment.
    pub fn system() -> Self {
        #[cfg(feature = "keychain")]
        let store: Arc<dyn KeyStore> = Arc::new(KeychainStore);
        #[cfg(not(feature = "keychain"))]
        let store: Arc<dyn KeyStore> = Arc::new(MemoryKeyStore::new());
        Self::new(store, EnvKeys::process())
    }

    pub fn lookup(&self, scope: &str, provider: &str) -> Option<(Secret, KeySource)> {
        // A keychain error (no Secret Service) is not fatal: fall through to the environment.
        if let Ok(Some(k)) = self.store.get(scope, provider) {
            return Some((k, KeySource::Keychain));
        }
        let env = preset(provider)?.env;
        self.env.get(env).map(|k| (k, KeySource::Env))
    }

    pub fn get(&self, scope: &str, provider: &str) -> Option<Secret> {
        self.lookup(scope, provider).map(|(k, _)| k)
    }

    pub fn source(&self, scope: &str, provider: &str) -> Option<KeySource> {
        self.lookup(scope, provider).map(|(_, s)| s)
    }

    pub fn set(&self, scope: &str, provider: &str, key: &str) -> Result<(), KeyError> {
        self.store.set(scope, provider, key)
    }

    pub fn delete(&self, scope: &str, provider: &str) -> Result<(), KeyError> {
        self.store.delete(scope, provider)
    }
}
