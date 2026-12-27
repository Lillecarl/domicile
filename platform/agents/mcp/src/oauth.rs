//! The OAuth 2.1 authorization server that `domicile mcp --http` runs for
//! itself, so a client such as claude.ai can sign in to the desk.
//!
//! A client registers itself (RFC 7591) and sends the user to `/authorize`,
//! which waits while the desk asks the user whether it may sign in. Their
//! answer on the desk is what lets it in; what the agent may then reach, the
//! user still decides on the desk at its first tool call. Codes are bound to
//! a PKCE S256 challenge.
//! Clients that signed in and refresh tokens are kept, refresh tokens only as
//! hashes, so a client stays signed in when the server restarts. See
//! `docs/AGENTS.md`.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use domicile_host::uri::{percent_encoded, UNRESERVED};
use domicile_protocol::{LogLevel, Subsystem};
use domicile_xdg::whole_file;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// A request's query or form fields.
pub(super) type Params = HashMap<String, String>;

/// The file in the state directory that keeps signed-in clients.
pub const SIGNED_IN_FILE: &str = "signed-in-agents.json";

/// How long an authorization code may wait to be exchanged.
const CODE_LIFETIME_MS: u64 = 2 * 60 * 1000;
/// How long an access token lasts.
const ACCESS_LIFETIME_MS: u64 = 60 * 60 * 1000;
/// How long a refresh token lasts unused.
const REFRESH_IDLE_MS: u64 = 30 * 24 * 60 * 60 * 1000;
/// How long the desk asks whether a client may sign in before the ask
/// counts as declined.
pub const ASK_MS: u64 = 2 * 60 * 1000;
/// How much longer than [`ASK_MS`] an ask is kept, so an answer the user
/// gives as the dialog closes still counts.
const ASK_SLACK_MS: u64 = 30 * 1000;
/// The most clients kept that never signed in. One signs in within minutes of
/// registering, so far fewer wait at once.
const MOST_UNSIGNED: usize = 100;
/// The most bytes a client's redirects take together.
const MOST_REDIRECT_BYTES: usize = 8 * 1024;
/// The longest name a client may give itself.
pub(crate) const MOST_NAME_CHARS: usize = 40;
/// The longest host name DNS allows.
const MOST_HOST_BYTES: usize = 253;

/// What the server keeps between runs.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Saved {
    clients: Vec<Client>,
    refresh: Vec<Refresh>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Client {
    id: String,
    name: String,
    redirect_uris: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Refresh {
    /// The token's SHA-256, in hex.
    hash: String,
    client: String,
    used_ms: u64,
    /// The hash of the token this one replaced, which works until the client
    /// uses what it got for it: the answer may have been lost on the way.
    #[serde(default)]
    replaced: Option<String>,
}

impl Refresh {
    /// Whether it still works at `now_ms`.
    fn good(&self, now_ms: u64) -> bool {
        now_ms.saturating_sub(self.used_ms) <= REFRESH_IDLE_MS
    }
}

/// A sign-in the desk is asking the user about, named by `id`, a secret only
/// the browser that started it holds. It answers only the request it was
/// made for.
struct Asked {
    id: String,
    client: String,
    redirect_uri: String,
    challenge: String,
    state: Option<String>,
    /// The number the page and the dialog both show, so the user allows
    /// the request their own browser made.
    matching: String,
    asked_ms: u64,
    answer: Answer,
}

/// What the user said when the desk asked whether a client may sign in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Said {
    Allowed,
    Declined,
    /// The desk couldn't ask, for this reason.
    Failed(String),
}

/// Where the desk puts the user's answer to a sign-in, once they give it.
#[derive(Debug, Clone, Default)]
pub struct Answer(Arc<Mutex<Option<Said>>>);

impl Answer {
    /// Answers the sign-in with what the user said.
    pub fn give(&self, said: Said) {
        *self.0.lock().unwrap() = Some(said);
    }

    fn given(&self) -> Option<Said> {
        self.0.lock().unwrap().clone()
    }
}

/// An authorization code waiting to be exchanged.
struct Code {
    code: String,
    client: String,
    redirect_uri: String,
    challenge: String,
    issued_ms: u64,
}

struct Access {
    token: String,
    client: String,
    /// The hash of the refresh token issued with it.
    refresh: String,
    expires_ms: u64,
}

/// A client signed in to the desk: one holding a refresh token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, schemars::JsonSchema)]
pub struct SignedIn {
    pub client: String,
    /// What the desk calls it: the name it registered, then its sites.
    pub name: String,
    /// When it last got tokens.
    pub last_used_ms: u64,
}

/// The clients signed in at `now_ms`, as kept at `path`, most recently used
/// first.
pub fn signed_in(path: &Path, now_ms: u64) -> Vec<SignedIn> {
    let saved = load_or_none(path);
    let mut signed_in: Vec<SignedIn> = saved
        .clients
        .iter()
        .filter_map(|client| {
            let last_used_ms = saved
                .refresh
                .iter()
                .filter(|refresh| refresh.client == client.id && refresh.good(now_ms))
                .map(|refresh| refresh.used_ms)
                .max()?;
            Some(SignedIn {
                client: client.id.clone(),
                name: named(client),
                last_used_ms,
            })
        })
        .collect();
    signed_in.sort_by_key(|signed_in| std::cmp::Reverse(signed_in.last_used_ms));
    signed_in
}

/// Signs `client` out, as kept at `path`: its refresh tokens are dropped, and
/// a running server drops its access tokens when it sees the file change. It
/// signs in again only once the user allows it on the desk. Gives the name
/// the desk remembers it by, if it knows `client`.
pub fn sign_out(path: &Path, client: &str) -> io::Result<Option<String>> {
    let _held = held(path)?;
    let mut saved = load(path)?;
    saved.refresh.retain(|refresh| refresh.client != client);
    write(path, &saved)?;
    Ok(saved
        .clients
        .iter()
        .find(|kept| kept.id == client)
        .map(named))
}

/// What `/authorize` answers.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Authorized {
    /// Send the browser here: the client, with a code or an error.
    Redirect(String),
    /// The desk is asking the user about the client named, showing
    /// `matching`: come back with `ask` to see what they said.
    Wait {
        client: String,
        ask: String,
        matching: String,
    },
    /// The user declined the client named, didn't answer in time, or the
    /// request names no ask the desk knows.
    Declined { client: String },
    /// The desk couldn't ask the user, for this reason.
    Failed(String),
    /// The request can't go back to the client, which is unknown or named a
    /// redirect it didn't register.
    Refused(String),
}

/// Asks the user on the desk whether the client named may sign in, going
/// back to the site named, showing the matching number its page shows, and
/// gives `Answer` what they say. Returns at once.
pub type Asks = dyn Fn(&str, &str, &str, Answer) + Send;

/// What the server knows of its kept file.
enum KeptFile {
    /// Read or written when it was last changed then, to see another process
    /// change it. `None` when there was none.
    Seen(Option<Seen>),
    /// The disk didn't give it, so writing it would lose what it holds.
    Unread,
}

/// The authorization server.
pub(super) struct Auth {
    issuer: String,
    path: Option<PathBuf>,
    saved: Saved,
    /// Clients that registered and have yet to sign in, oldest first.
    unsigned: Vec<Client>,
    codes: Vec<Code>,
    access: Vec<Access>,
    asked: Vec<Asked>,
    file: KeptFile,
    clock: Box<dyn Fn() -> u64 + Send>,
    random: Box<dyn FnMut() -> [u8; 32] + Send>,
    ask: Box<Asks>,
}

impl Auth {
    /// The server at `issuer`, its base URL, keeping what it must at `path`.
    /// `clock` is the time in milliseconds and `random` makes secrets.
    /// `ask` asks the user on the desk whether a client may sign in.
    pub(super) fn new(
        issuer: String,
        path: Option<PathBuf>,
        clock: impl Fn() -> u64 + Send + 'static,
        random: impl FnMut() -> [u8; 32] + Send + 'static,
        ask: impl Fn(&str, &str, &str, Answer) + Send + 'static,
    ) -> Auth {
        let mut auth = Auth {
            issuer,
            path,
            saved: Saved::default(),
            unsigned: Vec::new(),
            codes: Vec::new(),
            access: Vec::new(),
            asked: Vec::new(),
            file: KeptFile::Seen(None),
            clock: Box::new(clock),
            random: Box::new(random),
            ask: Box::new(ask),
        };
        auth.reread();
        auth
    }

    /// The MCP endpoint, which tokens are for.
    pub(super) fn resource(&self) -> String {
        format!("{}/mcp", self.issuer)
    }

    /// RFC 9728's protected resource metadata.
    pub(super) fn resource_metadata(&self) -> Value {
        json!({
            "resource": self.resource(),
            "authorization_servers": [self.issuer],
            "bearer_methods_supported": ["header"],
        })
    }

    /// RFC 8414's authorization server metadata.
    pub(super) fn metadata(&self) -> Value {
        let issuer = &self.issuer;
        json!({
            "issuer": issuer,
            "authorization_endpoint": format!("{issuer}/authorize"),
            "token_endpoint": format!("{issuer}/token"),
            "registration_endpoint": format!("{issuer}/register"),
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["none"],
        })
    }

    /// Registers a client from its metadata, answering RFC 7591's response
    /// or error.
    pub(super) fn register(&mut self, metadata: &Value) -> Result<Value, Value> {
        let redirect_uris: Vec<String> = match metadata["redirect_uris"].as_array() {
            Some(uris) if !uris.is_empty() => uris
                .iter()
                .map(|uri| uri.as_str().map(str::to_string))
                .collect::<Option<_>>()
                .ok_or_else(|| refusal("invalid_redirect_uri", "redirect_uris are strings"))?,
            _ => return Err(refusal("invalid_redirect_uri", "redirect_uris is required")),
        };
        if let Some(uri) = redirect_uris.iter().find(|uri| !redirectable(uri)) {
            return Err(refusal(
                "invalid_redirect_uri",
                &format!("{uri} is not a plain address, https or on this computer"),
            ));
        }
        if redirect_uris.iter().map(String::len).sum::<usize>() > MOST_REDIRECT_BYTES {
            return Err(refusal(
                "invalid_redirect_uri",
                &format!("redirect_uris are over {MOST_REDIRECT_BYTES} bytes"),
            ));
        }
        let name = metadata["client_name"]
            .as_str()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or("An agent")
            .to_string();
        // The desk's dialog names it in its title.
        if name.chars().count() > MOST_NAME_CHARS || name.chars().any(reorders) {
            return Err(refusal(
                "invalid_client_metadata",
                &format!(
                    "client_name is over {MOST_NAME_CHARS} characters or holds a control or text direction character"
                ),
            ));
        }
        let client = Client {
            id: self.secret(),
            name,
            redirect_uris,
        };
        let answer = json!({
            "client_id": client.id,
            "client_name": client.name,
            "redirect_uris": client.redirect_uris,
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
        });
        if self.unsigned.len() >= MOST_UNSIGNED {
            // One the user is signing in stays.
            let oldest = self.unsigned.iter().position(|client| {
                !self.asked.iter().any(|asked| asked.client == client.id)
                    && !self.codes.iter().any(|code| code.client == client.id)
            });
            if let Some(oldest) = oldest {
                self.unsigned.remove(oldest);
            }
        }
        self.unsigned.push(client);
        Ok(answer)
    }

    /// Answers `/authorize` with `query`. Without an `ask` field, it has the
    /// desk ask the user; with one, it answers with what they said.
    pub(super) fn authorize(&mut self, query: &Params) -> Authorized {
        let field = |name: &str| query.get(name).map(String::as_str).unwrap_or("");
        let Some(client) = self.client(field("client_id")).cloned() else {
            return Authorized::Refused("This app isn't registered with your desktop.".into());
        };
        let redirect_uri = field("redirect_uri");
        // Kept clients are checked too, not only new registrations.
        if !redirectable(redirect_uri)
            || !client
                .redirect_uris
                .iter()
                .any(|uri| same_place(uri, redirect_uri))
        {
            return Authorized::Refused(format!(
                "{} asked to go back to an address it didn't register.",
                client.name
            ));
        }
        let back = |error: &str| {
            let mut fields = vec![("error", error)];
            if let Some(state) = query.get("state") {
                fields.push(("state", state));
            }
            Authorized::Redirect(with_query(redirect_uri, &fields))
        };
        if field("response_type") != "code" {
            return back("unsupported_response_type");
        }
        if field("code_challenge_method") != "S256" || field("code_challenge").is_empty() {
            return back("invalid_request");
        }
        if query
            .get("resource")
            .is_some_and(|resource| *resource != self.resource())
        {
            return back("invalid_target");
        }
        let now = (self.clock)();
        self.asked
            .retain(|asked| now.saturating_sub(asked.asked_ms) < ASK_MS + ASK_SLACK_MS);
        let Some(id) = query.get("ask") else {
            if self
                .asked
                .iter()
                .any(|asked| asked.answer.given().is_none())
            {
                return Authorized::Failed(
                    "Your desktop is already asking about another sign-in. If you didn't start that one, \
                     don't allow it. Cancel it there, then try again."
                        .into(),
                );
            }
            let id = self.secret();
            let matching = self.matching();
            let answer = Answer::default();
            self.asked.push(Asked {
                id: id.clone(),
                client: client.id.clone(),
                redirect_uri: redirect_uri.to_string(),
                challenge: field("code_challenge").to_string(),
                state: query.get("state").cloned(),
                matching: matching.clone(),
                asked_ms: now,
                answer: answer.clone(),
            });
            (self.ask)(&client.name, authority(redirect_uri), &matching, answer);
            return Authorized::Wait {
                client: client.name,
                ask: id,
                matching,
            };
        };
        let Some(at) = self.asked.iter().position(|asked| {
            asked.id == *id
                && asked.client == client.id
                && asked.redirect_uri == redirect_uri
                && asked.challenge == field("code_challenge")
                && asked.state.as_ref() == query.get("state")
        }) else {
            return Authorized::Declined {
                client: client.name,
            };
        };
        let Some(said) = self.asked[at].answer.given() else {
            return Authorized::Wait {
                client: client.name,
                ask: id.clone(),
                matching: self.asked[at].matching.clone(),
            };
        };
        // An answer is read once.
        self.asked.remove(at);
        match said {
            Said::Declined => Authorized::Declined {
                client: client.name,
            },
            Said::Failed(why) => Authorized::Failed(why),
            Said::Allowed => {
                let code = self.code(&client.id, redirect_uri, field("code_challenge"));
                let mut fields = vec![("code", code.as_str())];
                if let Some(state) = query.get("state") {
                    fields.push(("state", state));
                }
                Authorized::Redirect(with_query(redirect_uri, &fields))
            }
        }
    }

    /// A new authorization code for `client`, going back to `redirect_uri`,
    /// bound to `challenge`.
    fn code(&mut self, client: &str, redirect_uri: &str, challenge: &str) -> String {
        let code = self.secret();
        self.codes.push(Code {
            code: code.clone(),
            client: client.to_string(),
            redirect_uri: redirect_uri.to_string(),
            challenge: challenge.to_string(),
            issued_ms: (self.clock)(),
        });
        code
    }

    /// Answers `/token` with `form`: tokens, or RFC 6749's error.
    pub(super) fn token(&mut self, form: &Params) -> Result<Value, Value> {
        let field = |name: &str| form.get(name).map(String::as_str).unwrap_or("");
        if form
            .get("resource")
            .is_some_and(|resource| *resource != self.resource())
        {
            return Err(refusal(
                "invalid_target",
                "tokens are only for this desktop",
            ));
        }
        let client = field("client_id").to_string();
        let now = (self.clock)();
        let _held = self.held();
        match field("grant_type") {
            "authorization_code" => {
                let at = self
                    .codes
                    .iter()
                    .position(|code| code.code == field("code"))
                    .ok_or_else(|| refusal("invalid_grant", "the code is unknown or used"))?;
                // Used or not, a code is tried once.
                let code = self.codes.remove(at);
                if now.saturating_sub(code.issued_ms) > CODE_LIFETIME_MS {
                    return Err(refusal("invalid_grant", "the code expired"));
                }
                if code.client != client || code.redirect_uri != field("redirect_uri") {
                    return Err(refusal("invalid_grant", "the code was for another client"));
                }
                if challenge(field("code_verifier")) != code.challenge {
                    return Err(refusal("invalid_grant", "the code verifier does not match"));
                }
                if let Some(at) = self.unsigned.iter().position(|kept| kept.id == client) {
                    self.saved.clients.push(self.unsigned.remove(at));
                }
                Ok(self.tokens(client, None, now))
            }
            "refresh_token" => {
                let hash = hashed(field("refresh_token"));
                self.saved.refresh.retain(|refresh| refresh.good(now));
                let at = self
                    .saved
                    .refresh
                    .iter()
                    .position(|refresh| {
                        refresh.client == client
                            && (refresh.hash == hash || refresh.replaced.as_ref() == Some(&hash))
                    })
                    .ok_or_else(|| refusal("invalid_grant", "the refresh token is unknown"))?;
                let standing = self.saved.refresh.remove(at);
                if standing.hash != hash {
                    // Its answer was lost, so nobody should hold these.
                    self.access.retain(|access| access.refresh != standing.hash);
                }
                Ok(self.tokens(client, Some(hash), now))
            }
            _ => Err(refusal(
                "unsupported_grant_type",
                "authorization_code or refresh_token",
            )),
        }
    }

    /// The client `token` signs in, if it is an access token this server
    /// issued that is still good.
    pub(super) fn client_of(&mut self, token: &str) -> Option<String> {
        self.reread();
        let now = (self.clock)();
        self.access.retain(|access| access.expires_ms > now);
        let access = self.access.iter().find(|access| access.token == token)?;
        let (client, refresh) = (access.client.clone(), access.refresh.clone());
        self.arrived(&refresh);
        Some(client)
    }

    /// Ends the token that the one hashed `refresh` replaced: the client has
    /// used what it got for it.
    fn arrived(&mut self, refresh: &str) {
        let waits = |kept: &Refresh| kept.hash == refresh && kept.replaced.is_some();
        if self.saved.refresh.iter().any(waits) {
            let _held = self.held();
            for kept in self.saved.refresh.iter_mut().filter(|kept| waits(kept)) {
                kept.replaced = None;
            }
            self.save();
        }
    }

    /// New tokens for `client`, in place of the refresh token hashed
    /// `replaced`.
    fn tokens(&mut self, client: String, replaced: Option<String>, now: u64) -> Value {
        let access = self.secret();
        let refresh = self.secret();
        self.access.push(Access {
            token: access.clone(),
            client: client.clone(),
            refresh: hashed(&refresh),
            expires_ms: now + ACCESS_LIFETIME_MS,
        });
        self.saved.refresh.push(Refresh {
            hash: hashed(&refresh),
            client,
            used_ms: now,
            replaced,
        });
        self.save();
        json!({
            "access_token": access,
            "token_type": "Bearer",
            "expires_in": ACCESS_LIFETIME_MS / 1000,
            "refresh_token": refresh,
        })
    }

    /// What the desk calls the agent `client` signed in as: the name it
    /// registered, then every site it may go back to. `None` when `client`
    /// is no longer kept.
    pub(super) fn named(&self, client: &str) -> Option<String> {
        self.client(client).map(named)
    }

    fn client(&self, id: &str) -> Option<&Client> {
        self.saved
            .clients
            .iter()
            .chain(&self.unsigned)
            .find(|client| client.id == id)
    }

    /// Four digits for the user to match between page and dialog.
    fn matching(&mut self) -> String {
        let bytes = (self.random)();
        format!(
            "{:04}",
            u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) % 10_000
        )
    }

    fn secret(&mut self) -> String {
        base64url(&(self.random)())
    }

    /// Takes up what another process, such as Settings signing a client
    /// out, wrote to the kept file: a client with no refresh token left loses
    /// its access tokens too.
    fn reread(&mut self) {
        let Some(path) = &self.path else { return };
        let modified = modified(path);
        if matches!(self.file, KeptFile::Seen(seen) if seen == modified) {
            return;
        }
        // Kept as it was when unreadable: one bad read signs nobody out.
        let bytes = match whole_file::read(path) {
            Ok(bytes) => bytes,
            Err(why) => {
                // Said once, as every request reads it again until it can.
                if !matches!(self.file, KeptFile::Unread) {
                    unreadable(path, &why);
                }
                self.file = KeptFile::Unread;
                return;
            }
        };
        self.file = KeptFile::Seen(modified);
        match parsed(bytes) {
            Ok(saved) => self.saved = saved,
            Err(why) => {
                unreadable(path, &why);
                return;
            }
        }
        let saved = &self.saved;
        self.access.retain(|access| {
            saved
                .refresh
                .iter()
                .any(|refresh| refresh.client == access.client)
        });
    }

    /// Holds the kept file, as last written, until what this answers is
    /// dropped, so a sign-out in another process is never written over. One
    /// that can't be held is said, and used as it is.
    fn held(&mut self) -> Option<fs::File> {
        let path = self.path.clone()?;
        let held = held(&path);
        self.reread();
        match held {
            Ok(held) => Some(held),
            Err(why) => {
                crate::said::say(
                    Subsystem::Agents,
                    LogLevel::Error,
                    &format!("could not lock {}: {why}", path.display()),
                );
                None
            }
        }
    }

    fn save(&mut self) {
        let Some(path) = &self.path else { return };
        let written = match self.file {
            KeptFile::Unread => Err(io::Error::other("what it holds can't be read")),
            KeptFile::Seen(_) => {
                let written = write(path, &self.saved);
                self.file = KeptFile::Seen(modified(path));
                written
            }
        };
        if let Err(why) = written {
            crate::said::say(
                Subsystem::Agents,
                LogLevel::Error,
                &format!(
                    "could not save signed-in agents to {}: {why}",
                    path.display()
                ),
            );
        }
    }
}

/// A file's time, length and inode: each write makes a new file, so they
/// tell two apart within one tick of a coarse clock.
type Seen = (SystemTime, u64, u64);

fn modified(path: &Path) -> Option<Seen> {
    let metadata = fs::metadata(path).ok()?;
    Some((metadata.modified().ok()?, metadata.len(), metadata.ino()))
}

/// Waits until no other process writes the kept file at `path`, and keeps
/// others from it until the answer is dropped.
fn held(path: &Path) -> io::Result<fs::File> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path.with_extension("lock"))?;
    lock.lock()?;
    Ok(lock)
}

/// Writes `saved` to `path`, which the caller holds ([`held`]).
fn write(path: &Path, saved: &Saved) -> io::Result<()> {
    whole_file::write(
        path,
        &serde_json::to_vec_pretty(saved).expect("it serializes"),
    )
}

/// What `path` keeps: nothing when there is no such file.
fn load(path: &Path) -> io::Result<Saved> {
    parsed(whole_file::read(path)?)
}

fn parsed(bytes: Option<Vec<u8>>) -> io::Result<Saved> {
    match bytes {
        Some(bytes) => serde_json::from_slice(&bytes).map_err(io::Error::from),
        None => Ok(Saved::default()),
    }
}

/// Whether `character` can break a line or change the order of the text
/// around it, so the dialog would read as something else.
pub(crate) fn reorders(character: char) -> bool {
    character.is_control()
        || matches!(
            character,
            '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
        )
}

/// [`load`], with a file it can't read logged and read as nothing.
fn load_or_none(path: &Path) -> Saved {
    load(path).unwrap_or_else(|why| {
        unreadable(path, &why);
        Saved::default()
    })
}

fn unreadable(path: &Path, why: &io::Error) {
    crate::said::say(
        Subsystem::Agents,
        LogLevel::Error,
        &format!(
            "could not read the signed-in agents in {}: {why}",
            path.display()
        ),
    );
}

fn refusal(error: &str, description: &str) -> Value {
    json!({"error": error, "error_description": description})
}

/// Whether a client may be sent back to `uri`: over https, or to this
/// computer, at a plain host and port, so the site the dialog names is where
/// a browser goes. It goes back in a header, so it is printable ASCII.
fn redirectable(uri: &str) -> bool {
    uri.bytes().all(|byte| byte.is_ascii_graphic())
        && plain(authority(uri))
        && (uri.starts_with("https://") || on_this_computer(uri))
}

/// Whether `uri` goes to this computer over http.
fn on_this_computer(uri: &str) -> bool {
    ["http://localhost", "http://127.0.0.1", "http://[::1]"]
        .iter()
        .any(|base| {
            uri.strip_prefix(base)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with([':', '/']))
        })
}

/// Whether a client that registered `registered` may go back to `asked`: the
/// same address, but for the port of one on this computer, which an agent
/// picks as it runs (RFC 8252, 7.3).
fn same_place(registered: &str, asked: &str) -> bool {
    let portless = |uri: &str| uri.replacen(authority(uri), site(uri), 1);
    if on_this_computer(registered) && on_this_computer(asked) {
        portless(registered) == portless(asked)
    } else {
        registered == asked
    }
}

/// Whether `authority` is a host name or address and maybe a port, with
/// nothing browsers may read otherwise: no user, backslash or empty host.
fn plain(authority: &str) -> bool {
    let (named, port) = match authority.strip_prefix("[::1]") {
        Some(rest) => (true, rest),
        None => {
            let (host, port) = authority.split_at(authority.find(':').unwrap_or(authority.len()));
            let named = (1..=MOST_HOST_BYTES).contains(&host.len())
                && host
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'));
            (named, port)
        }
    };
    let ported = match port.strip_prefix(':') {
        Some(port) => port.bytes().all(|byte| byte.is_ascii_digit()) && port.parse::<u16>().is_ok(),
        None => port.is_empty(),
    };
    named && ported
}

/// `uri` with `fields` added to its query.
fn with_query(uri: &str, fields: &[(&str, &str)]) -> String {
    let joined = fields
        .iter()
        .map(|(name, value)| format!("{name}={}", percent_encoded(value, UNRESERVED)))
        .collect::<Vec<_>>()
        .join("&");
    let separator = if uri.contains('?') { '&' } else { '?' };
    format!("{uri}{separator}{joined}")
}

/// Where `uri` goes, for the user to check: `claude.ai` for
/// `https://claude.ai/api/mcp/auth_callback`.
fn authority(uri: &str) -> &str {
    let after_scheme = uri.split_once("://").map_or(uri, |(_, rest)| rest);
    after_scheme
        .split(['/', '?', '#'])
        .next()
        .expect("a split has a first piece")
}

/// `client`'s name, then every site it may go back to.
fn named(client: &Client) -> String {
    let sites: BTreeSet<String> = client
        .redirect_uris
        .iter()
        .map(|uri| site(uri).to_ascii_lowercase())
        .collect();
    let sites = sites.into_iter().collect::<Vec<_>>().join(", ");
    format!("{} ({sites})", client.name)
}

/// The site `uri` goes to: its [`authority`] with no port, which an agent on
/// the user's computer picks anew each time.
fn site(uri: &str) -> &str {
    let authority = authority(uri);
    match authority.rsplit_once(':') {
        Some((host, port)) if port.bytes().all(|byte| byte.is_ascii_digit()) => host,
        _ => authority,
    }
}

/// What the desk remembers `client` by: not its id, which its sign-in page
/// goes by.
pub(super) fn sign_in(client: &str) -> String {
    hashed(client)
}

/// PKCE's S256 challenge for `verifier`.
fn challenge(verifier: &str) -> String {
    base64url(&Sha256::digest(verifier.as_bytes()))
}

fn hashed(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub(super) fn base64url(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread;

    use super::*;

    const ISSUER: &str = "https://desk.example";
    const VERIFIER: &str = "a-verifier-long-enough-to-be-a-real-one-0123456789";

    /// What the desk asked the user: the client, the site, the matching
    /// number and where the answer goes.
    type AskedUser = (String, String, String, Answer);

    /// A server whose clock `now` sets, whose secrets count up, and what
    /// it asked the user.
    struct Desk {
        auth: Auth,
        now: Arc<AtomicU64>,
        asked: Arc<Mutex<Vec<AskedUser>>>,
    }

    fn desk(path: Option<PathBuf>) -> Desk {
        let now = Arc::new(AtomicU64::new(1_000));
        let asked = Arc::new(Mutex::new(Vec::new()));
        let counter = Arc::new(AtomicU64::new(0));
        let auth = Auth::new(
            ISSUER.to_string(),
            path,
            {
                let now = Arc::clone(&now);
                move || now.load(Ordering::SeqCst)
            },
            move || {
                // Never the same twice, as secrets are.
                let next = counter.fetch_add(1, Ordering::SeqCst).to_le_bytes();
                std::array::from_fn(|at| next[at % next.len()])
            },
            {
                let asked = Arc::clone(&asked);
                move |client: &str, site: &str, matching: &str, answer: Answer| {
                    asked.lock().unwrap().push((
                        client.to_string(),
                        site.to_string(),
                        matching.to_string(),
                        answer,
                    ));
                }
            },
        );
        Desk { auth, now, asked }
    }

    impl Desk {
        /// Starts `query`'s sign-in: the id to come back with.
        fn started(&mut self, query: &Params) -> String {
            let Authorized::Wait { ask, .. } = self.auth.authorize(query) else {
                panic!("the desk didn't ask");
            };
            ask
        }

        /// The user's last answer goes to `said`.
        fn says(&self, said: Said) {
            self.asked.lock().unwrap().last().unwrap().3.give(said);
        }

        fn registered(&mut self) -> String {
            self.auth
                .register(&json!({
                    "client_name": "Claude",
                    "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"],
                }))
                .unwrap()["client_id"]
                .as_str()
                .unwrap()
                .to_string()
        }

        fn code(&mut self, client: &str) -> String {
            let ask = self.started(&asking(client));
            self.says(Said::Allowed);
            let Authorized::Redirect(to) = self.auth.authorize(&coming_back(client, &ask)) else {
                panic!("not let in");
            };
            query_of(&to)["code"].clone()
        }

        fn exchanged(&mut self, client: &str, code: &str) -> Result<Value, Value> {
            self.auth.token(&params(&[
                ("grant_type", "authorization_code"),
                ("client_id", client),
                ("code", code),
                ("redirect_uri", "https://claude.ai/api/mcp/auth_callback"),
                ("code_verifier", VERIFIER),
            ]))
        }

        /// Registers a client and gets its tokens.
        fn signs_in(&mut self) -> (String, Value) {
            let client = self.registered();
            let code = self.code(&client);
            let tokens = self.exchanged(&client, &code).unwrap();
            (client, tokens)
        }
    }

    fn params(fields: &[(&str, &str)]) -> Params {
        fields
            .iter()
            .map(|(name, value)| ((*name).to_string(), (*value).to_string()))
            .collect()
    }

    fn asking(client: &str) -> Params {
        params(&[
            ("response_type", "code"),
            ("client_id", client),
            ("redirect_uri", "https://claude.ai/api/mcp/auth_callback"),
            ("code_challenge", &challenge(VERIFIER)),
            ("code_challenge_method", "S256"),
            ("state", "a state&more"),
            ("resource", "https://desk.example/mcp"),
        ])
    }

    /// [`asking`], come back to see what the user said about `ask`.
    fn coming_back(client: &str, ask: &str) -> Params {
        let mut query = asking(client);
        query.insert("ask".into(), ask.into());
        query
    }

    fn query_of(uri: &str) -> HashMap<String, String> {
        let (_, query) = uri.split_once('?').unwrap();
        query
            .split('&')
            .map(|field| {
                let (name, value) = field.split_once('=').unwrap();
                let value = value.replace("%20", " ").replace("%26", "&");
                (name.to_string(), value)
            })
            .collect()
    }

    #[test]
    fn metadata_names_its_endpoints_and_only_s256() {
        let desk = desk(None);
        let metadata = desk.auth.metadata();
        assert_eq!(metadata["issuer"], ISSUER);
        assert_eq!(metadata["token_endpoint"], "https://desk.example/token");
        assert_eq!(
            metadata["registration_endpoint"],
            "https://desk.example/register"
        );
        assert_eq!(
            metadata["code_challenge_methods_supported"],
            json!(["S256"])
        );
        assert_eq!(
            desk.auth.resource_metadata()["resource"],
            "https://desk.example/mcp"
        );
    }

    #[test]
    fn a_client_registers_only_https_or_loopback_redirects() {
        let mut desk = desk(None);
        let refused = desk
            .auth
            .register(&json!({"redirect_uris": ["http://evil.example/back"]}))
            .unwrap_err();
        assert_eq!(refused["error"], "invalid_redirect_uri");
        assert!(desk
            .auth
            .register(&json!({"redirect_uris": ["http://localhost.evil.example/back"]}))
            .is_err());
        assert!(desk
            .auth
            .register(&json!({"redirect_uris": ["https://claude.ai@evil.example/back"]}))
            .is_err());
        for uri in [
            "https://desk.example/é",
            "https://evil.example\\.claude.ai/back",
        ] {
            assert_eq!(
                desk.auth
                    .register(&json!({"redirect_uris": [uri]}))
                    .unwrap_err()["error"],
                "invalid_redirect_uri",
                "{uri}"
            );
        }
        let many = vec!["https://claude.ai/back"; MOST_REDIRECT_BYTES / 20];
        assert_eq!(
            desk.auth
                .register(&json!({"redirect_uris": many}))
                .unwrap_err()["error"],
            "invalid_redirect_uri"
        );
        for name in ["Claude\nAllow everything", &"Claude".repeat(10)] {
            assert_eq!(
                desk.auth
                    .register(
                        &json!({"client_name": name, "redirect_uris": ["https://claude.ai/back"]})
                    )
                    .unwrap_err()["error"],
                "invalid_client_metadata"
            );
        }
        let registered = desk
            .auth
            .register(&json!({"redirect_uris": ["http://127.0.0.1:4567/callback"]}))
            .unwrap();
        assert_eq!(registered["client_name"], "An agent");
        assert_eq!(registered["token_endpoint_auth_method"], "none");
    }

    #[test]
    fn authorize_refuses_an_unknown_client_or_redirect_without_going_back() {
        let mut desk = desk(None);
        assert!(matches!(
            desk.auth.authorize(&asking("nobody")),
            Authorized::Refused(_)
        ));
        let client = desk.registered();
        let mut elsewhere = asking(&client);
        elsewhere.insert("redirect_uri".into(), "https://evil.example/".into());
        assert!(matches!(
            desk.auth.authorize(&elsewhere),
            Authorized::Refused(_)
        ));
    }

    #[test]
    fn authorize_sends_a_bad_request_back_with_its_state() {
        let mut desk = desk(None);
        let client = desk.registered();
        let mut plain = asking(&client);
        plain.insert("code_challenge_method".into(), "plain".into());
        let Authorized::Redirect(to) = desk.auth.authorize(&plain) else {
            panic!("not sent back");
        };
        assert_eq!(query_of(&to)["error"], "invalid_request");
        assert_eq!(query_of(&to)["state"], "a state&more");
    }

    #[test]
    fn allowing_on_the_desk_lets_one_client_in_once() {
        let mut desk = desk(None);
        let client = desk.registered();
        let Authorized::Wait { ask, matching, .. } = desk.auth.authorize(&asking(&client)) else {
            panic!("the desk didn't ask");
        };
        {
            let asked = desk.asked.lock().unwrap();
            assert_eq!(asked.len(), 1);
            assert_eq!(
                (
                    asked[0].0.as_str(),
                    asked[0].1.as_str(),
                    asked[0].2.as_str()
                ),
                ("Claude", "claude.ai", matching.as_str())
            );
        }
        assert_eq!(matching.len(), 4);
        assert_eq!(
            desk.auth.authorize(&coming_back(&client, &ask)),
            Authorized::Wait {
                client: "Claude".into(),
                ask: ask.clone(),
                matching,
            },
            "it waits until the user answers"
        );
        desk.says(Said::Allowed);
        let Authorized::Redirect(to) = desk.auth.authorize(&coming_back(&client, &ask)) else {
            panic!("not let in");
        };
        assert!(to.starts_with("https://claude.ai/api/mcp/auth_callback?code="));
        assert_eq!(query_of(&to)["state"], "a state&more");
        assert_eq!(
            desk.auth.authorize(&coming_back(&client, &ask)),
            Authorized::Declined {
                client: "Claude".into()
            },
            "an answer lets in once"
        );
    }

    #[test]
    fn declining_failing_or_not_answering_lets_nothing_in() {
        let mut desk = desk(None);
        let client = desk.registered();
        let declined = desk.started(&asking(&client));
        desk.says(Said::Declined);
        assert_eq!(
            desk.auth.authorize(&coming_back(&client, &declined)),
            Authorized::Declined {
                client: "Claude".into()
            }
        );
        let failed = desk.started(&asking(&client));
        desk.says(Said::Failed("no shell".into()));
        assert_eq!(
            desk.auth.authorize(&coming_back(&client, &failed)),
            Authorized::Failed("no shell".into())
        );
        let unanswered = desk.started(&asking(&client));
        desk.now.fetch_add(ASK_MS + ASK_SLACK_MS, Ordering::SeqCst);
        desk.says(Said::Allowed);
        assert!(matches!(
            desk.auth.authorize(&coming_back(&client, &unanswered)),
            Authorized::Declined { .. }
        ));
    }

    #[test]
    fn an_answer_lets_in_only_the_request_it_was_asked_for() {
        let mut desk = desk(None);
        let client = desk.registered();
        let ask = desk.started(&asking(&client));
        desk.says(Said::Allowed);
        let mut other_state = coming_back(&client, &ask);
        other_state.insert("state".into(), "another".into());
        let mut other_challenge = coming_back(&client, &ask);
        other_challenge.insert("code_challenge".into(), challenge("another verifier"));
        for other in [other_state, other_challenge] {
            assert!(matches!(
                desk.auth.authorize(&other),
                Authorized::Declined { .. }
            ));
        }
        assert!(matches!(
            desk.auth.authorize(&coming_back(&client, "made-up")),
            Authorized::Declined { .. }
        ));
    }

    #[test]
    fn the_desk_asks_about_one_sign_in_at_a_time() {
        let mut desk = desk(None);
        let client = desk.registered();
        desk.started(&asking(&client));
        assert!(matches!(
            desk.auth.authorize(&asking(&client)),
            Authorized::Failed(_)
        ));
        assert_eq!(desk.asked.lock().unwrap().len(), 1);
        desk.says(Said::Declined);
        desk.started(&asking(&client));
    }

    #[test]
    fn a_code_and_its_verifier_get_tokens_once() {
        let mut desk = desk(None);
        let client = desk.registered();
        let code = desk.code(&client);
        let tokens = desk.exchanged(&client, &code).unwrap();
        assert_eq!(tokens["token_type"], "Bearer");
        assert!(desk
            .auth
            .client_of(tokens["access_token"].as_str().unwrap())
            .is_some());
        assert!(desk.auth.client_of("made-up").is_none());
        assert_eq!(
            desk.exchanged(&client, &code).unwrap_err()["error"],
            "invalid_grant"
        );
    }

    #[test]
    fn a_code_with_the_wrong_verifier_or_too_late_gets_nothing() {
        let mut desk = desk(None);
        let client = desk.registered();
        let code = desk.code(&client);
        let wrong = desk.auth.token(&params(&[
            ("grant_type", "authorization_code"),
            ("client_id", &client),
            ("code", &code),
            ("redirect_uri", "https://claude.ai/api/mcp/auth_callback"),
            ("code_verifier", "another verifier"),
        ]));
        assert_eq!(wrong.unwrap_err()["error"], "invalid_grant");
        let late = desk.code(&client);
        desk.now.fetch_add(CODE_LIFETIME_MS + 1, Ordering::SeqCst);
        assert_eq!(
            desk.exchanged(&client, &late).unwrap_err()["error"],
            "invalid_grant"
        );
    }

    #[test]
    fn an_access_token_lasts_an_hour() {
        let mut desk = desk(None);
        let (_, tokens) = desk.signs_in();
        desk.now.fetch_add(ACCESS_LIFETIME_MS, Ordering::SeqCst);
        assert!(desk
            .auth
            .client_of(tokens["access_token"].as_str().unwrap())
            .is_none());
    }

    #[test]
    fn a_refresh_token_works_once_and_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("signed-in.json");
        let mut first = desk(Some(path.clone()));
        let (client, tokens) = first.signs_in();
        let refresh = tokens["refresh_token"].as_str().unwrap().to_string();
        assert!(!fs::read_to_string(&path).unwrap().contains(&refresh));

        let mut second = desk(Some(path));
        let refreshing = params(&[
            ("grant_type", "refresh_token"),
            ("client_id", &client),
            ("refresh_token", &refresh),
        ]);
        let tokens = second.auth.token(&refreshing).unwrap();
        assert!(second
            .auth
            .client_of(tokens["access_token"].as_str().unwrap())
            .is_some());
        assert_eq!(
            second.auth.token(&refreshing).unwrap_err()["error"],
            "invalid_grant"
        );
    }

    /// Trades `refresh` for tokens, as `client`.
    fn refreshed(desk: &mut Desk, client: &str, refresh: &Value) -> Result<Value, Value> {
        desk.auth.token(&params(&[
            ("grant_type", "refresh_token"),
            ("client_id", client),
            ("refresh_token", refresh.as_str().unwrap()),
        ]))
    }

    #[test]
    fn a_client_whose_refresh_answer_was_lost_asks_again() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("signed-in.json");
        let mut desk = desk(Some(path.clone()));
        let client = desk.registered();
        let code = desk.code(&client);
        let first = desk.exchanged(&client, &code).unwrap();

        let lost = refreshed(&mut desk, &client, &first["refresh_token"]).unwrap();
        let mut desk = self::desk(Some(path));
        let again = refreshed(&mut desk, &client, &first["refresh_token"]).unwrap();
        assert_eq!(
            refreshed(&mut desk, &client, &lost["refresh_token"]).unwrap_err()["error"],
            "invalid_grant",
            "one answer stands at a time"
        );

        let next = refreshed(&mut desk, &client, &again["refresh_token"]).unwrap();
        assert_eq!(
            refreshed(&mut desk, &client, &first["refresh_token"]).unwrap_err()["error"],
            "invalid_grant",
            "the client used what replaced it"
        );
        assert!(refreshed(&mut desk, &client, &next["refresh_token"]).is_ok());
    }

    #[test]
    fn a_lost_answer_s_access_token_stops_once_the_client_asks_again() {
        let mut desk = desk(None);
        let client = desk.registered();
        let code = desk.code(&client);
        let first = desk.exchanged(&client, &code).unwrap();
        let lost = refreshed(&mut desk, &client, &first["refresh_token"]).unwrap();
        refreshed(&mut desk, &client, &first["refresh_token"]).unwrap();

        assert!(desk
            .auth
            .client_of(lost["access_token"].as_str().unwrap())
            .is_none());
        assert!(
            desk.auth
                .client_of(first["access_token"].as_str().unwrap())
                .is_some(),
            "a request still under way with the last one goes on"
        );
    }

    #[test]
    fn a_file_that_turns_unreadable_signs_nobody_out() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("signed-in.json");
        let mut desk = desk(Some(path.clone()));
        let (_, tokens) = desk.signs_in();

        fs::write(&path, "{\"clients\": [").unwrap();

        assert!(sign_out(&path, "another").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"clients\": [");
        let access = tokens["access_token"].as_str().unwrap();
        assert!(desk.auth.client_of(access).is_some());
    }

    #[test]
    fn a_file_the_disk_fails_to_give_is_not_written_over_and_is_read_once_it_can_be() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("signed-in.json");
        let mut first = desk(Some(path.clone()));
        let (client, _) = first.signs_in();
        let held = fs::read(&path).unwrap();
        // Reading a directory fails, as reading a file on a bad disk does.
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();

        let mut second = desk(Some(path.clone()));
        second.signs_in();
        fs::remove_dir(&path).unwrap();
        fs::write(&path, &held).unwrap();
        second.auth.save();
        assert_eq!(fs::read(&path).unwrap(), held);

        second.auth.reread();
        assert!(second.auth.client(&client).is_some());
    }

    #[test]
    fn signing_a_client_out_ends_its_tokens_in_a_running_server() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("signed-in.json");
        let mut desk = desk(Some(path.clone()));
        let (client, tokens) = desk.signs_in();
        let access = tokens["access_token"].as_str().unwrap().to_string();
        assert_eq!(
            signed_in(&path, 1_000 + REFRESH_IDLE_MS),
            vec![SignedIn {
                client: client.clone(),
                name: "Claude (claude.ai)".into(),
                last_used_ms: 1_000,
            }]
        );
        assert_eq!(
            signed_in(&path, 1_001 + REFRESH_IDLE_MS),
            Vec::new(),
            "its refresh token ran out"
        );

        sign_out(&path, &client).unwrap();
        assert_eq!(signed_in(&path, 1_000), Vec::new());
        assert!(desk.auth.client_of(&access).is_none());
        let refreshing = params(&[
            ("grant_type", "refresh_token"),
            ("client_id", &client),
            ("refresh_token", tokens["refresh_token"].as_str().unwrap()),
        ]);
        assert_eq!(
            desk.auth.token(&refreshing).unwrap_err()["error"],
            "invalid_grant"
        );
    }

    #[test]
    fn a_client_registering_leaves_one_signed_out_elsewhere_signed_out() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("signed-in.json");
        let mut desk = desk(Some(path.clone()));
        let (client, _) = desk.signs_in();

        sign_out(&path, &client).unwrap();
        desk.registered();
        assert_eq!(signed_in(&path, 1_000), Vec::new());
    }

    #[test]
    fn a_client_is_kept_only_once_it_signs_in() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("signed-in.json");
        let mut desk = desk(Some(path.clone()));
        let client = desk.registered();
        assert!(!path.exists());
        let code = desk.code(&client);
        desk.exchanged(&client, &code).unwrap();
        assert_eq!(load(&path).unwrap().clients.len(), 1);
    }

    #[test]
    fn the_oldest_clients_that_never_signed_in_are_dropped_past_the_most() {
        let mut desk = desk(None);
        let (signed_in, _) = desk.signs_in();
        let oldest = desk.registered();
        let answering = desk.registered();
        let ask = desk.started(&asking(&answering));
        for _ in 0..MOST_UNSIGNED {
            desk.registered();
        }

        assert!(matches!(
            desk.auth.authorize(&asking(&oldest)),
            Authorized::Refused(_)
        ));
        desk.says(Said::Allowed);
        let Authorized::Redirect(to) = desk.auth.authorize(&coming_back(&answering, &ask)) else {
            panic!("a client the desk asked about was dropped");
        };
        desk.registered();
        let code = query_of(&to)["code"].clone();
        desk.exchanged(&answering, &code).unwrap();
        desk.started(&asking(&signed_in));
    }

    /// Every token refreshed writes the kept file, as a sign-out does.
    #[test]
    fn a_sign_out_holds_while_another_client_refreshes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("signed-in.json");
        let mut desk = desk(Some(path.clone()));
        let other = desk.registered();
        let code = desk.code(&other);
        let mut tokens = desk.exchanged(&other, &code).unwrap();
        for _ in 0..20 {
            let client = desk.registered();
            let code = desk.code(&client);
            desk.exchanged(&client, &code).unwrap();
            thread::scope(|scope| {
                let signing_out = scope.spawn(|| sign_out(&path, &client));
                while !signing_out.is_finished() {
                    let refreshing = params(&[
                        ("grant_type", "refresh_token"),
                        ("client_id", &other),
                        ("refresh_token", tokens["refresh_token"].as_str().unwrap()),
                    ]);
                    tokens = desk.auth.token(&refreshing).unwrap();
                }
                signing_out.join().unwrap().unwrap();
            });
            let left = signed_in(&path, 1_000);
            assert!(left.iter().all(|kept| kept.client == other), "{left:?}");
        }
    }

    #[test]
    fn a_redirect_names_the_host_a_browser_goes_to() {
        for good in [
            "https://site.example/api/mcp/auth_callback",
            "https://site.example",
            "https://desk.example:8443/back?a=b",
            "http://localhost:8123/callback",
            "http://127.0.0.1/",
            "http://[::1]:80/back",
            "http://[::1]/back",
        ] {
            assert!(redirectable(good), "{good}");
        }
        for bad in [
            "https:///other.example/back",
            "https://site.example@other.example/back",
            "https://site.example).other.example/back",
            "https://site.example\\.other.example/back",
            "https://site.example/é",
            "https://a.example/ b",
            "http://other.example/back",
        ] {
            assert!(!redirectable(bad), "{bad}");
        }
        for port in [":", ":+80", ":80:90", ":65536"] {
            assert!(!plain(&format!("site.example{port}")), "{port}");
        }
    }

    #[test]
    fn a_client_on_this_computer_goes_back_to_any_port() {
        let mut desk = desk(None);
        let mut goes_back = |registered: &str, asked: &str| {
            let client = desk
                .auth
                .register(&json!({"redirect_uris": [registered]}))
                .unwrap()["client_id"]
                .as_str()
                .unwrap()
                .to_string();
            let mut asking = asking(&client);
            asking.insert("redirect_uri".into(), asked.into());
            asking.insert("response_type".into(), "none".into());
            // Sent back for its response type, once its address passes.
            match desk.auth.authorize(&asking) {
                Authorized::Redirect(to) => to.starts_with(asked),
                _ => false,
            }
        };
        for (registered, asked) in [
            ("http://127.0.0.1/back", "http://127.0.0.1:4567/back"),
            ("http://127.0.0.1:80/back", "http://127.0.0.1:4567/back"),
            ("http://localhost:1/back?a=b", "http://localhost/back?a=b"),
            ("http://[::1]:1/back", "http://[::1]:4567/back"),
        ] {
            assert!(goes_back(registered, asked), "{registered} {asked}");
        }
        for (registered, asked) in [
            ("http://127.0.0.1:1/back", "http://127.0.0.1:1/other"),
            ("http://127.0.0.1:1/back", "http://localhost:1/back"),
            ("http://127.0.0.1:1/back", "https://127.0.0.1:1/back"),
            ("https://127.0.0.1:1/back", "https://127.0.0.1:2/back"),
            ("https://a.example/back", "https://a.example:2/back"),
            ("https://a.example/back", "http://127.0.0.1:2/back"),
        ] {
            assert!(!goes_back(registered, asked), "{registered} {asked}");
        }
    }

    #[test]
    fn a_name_that_reorders_the_dialog_is_refused() {
        let mut desk = desk(None);
        let refused = desk.auth.register(
            &json!({"client_name": "Claude\u{202e}", "redirect_uris": ["https://site.example/back"]}),
        );
        assert_eq!(refused.unwrap_err()["error"], "invalid_client_metadata");
    }

    /// Someone else may have started the one the desk asks about, so the page
    /// never sends the user to allow it.
    #[test]
    fn a_sign_in_that_finds_another_waiting_says_not_to_allow_that_one() {
        let mut desk = desk(None);
        let client = desk.registered();
        desk.started(&asking(&client));
        let Authorized::Failed(why) = desk.auth.authorize(&asking(&client)) else {
            panic!("it asked about two");
        };
        assert!(why.contains("Cancel it there"), "{why}");
    }

    #[test]
    fn an_agent_is_named_for_every_site_it_may_go_back_to() {
        let mut desk = desk(None);
        let mut named = |name: &str, redirects: &[&str]| {
            let registered = desk
                .auth
                .register(&json!({"client_name": name, "redirect_uris": redirects}))
                .unwrap();
            desk.auth
                .named(registered["client_id"].as_str().unwrap())
                .unwrap()
        };
        assert_eq!(
            named("Claude", &["https://Site.example/api/back"]),
            "Claude (site.example)"
        );
        assert_eq!(
            named(
                "Claude",
                &["https://site.example/back", "https://other.example/back"]
            ),
            "Claude (other.example, site.example)"
        );
        assert_eq!(
            named(
                "Claude Code",
                &["http://localhost:8123/back", "http://localhost:9/back"]
            ),
            "Claude Code (localhost)"
        );
        assert_eq!(named("Editor", &["http://[::1]:80/back"]), "Editor ([::1])");
        assert_eq!(named("Editor", &["http://[::1]/back"]), "Editor ([::1])");
    }

    #[test]
    fn tokens_for_another_resource_are_refused() {
        let mut desk = desk(None);
        let client = desk.registered();
        let mut elsewhere = asking(&client);
        elsewhere.insert("resource".into(), "https://other.example/mcp".into());
        let Authorized::Redirect(to) = desk.auth.authorize(&elsewhere) else {
            panic!("not sent back");
        };
        assert_eq!(query_of(&to)["error"], "invalid_target");
    }
}
