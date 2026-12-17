use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use ring::{
    rand::{SecureRandom, SystemRandom},
    signature,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
#[cfg(windows)]
#[path = "chatgpt_vault.rs"]
mod vault;

use tauri::{async_runtime::Mutex, AppHandle, Manager, State, Url};
use tauri_plugin_http::reqwest::{Client, Response};
use tauri_plugin_opener::OpenerExt;

const AUTH: &str = "https://auth.openai.com";
const API: &str = "https://api.openai.com/v1";
const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";

#[derive(Default)]
pub struct ChatGptAccount {
    state: Mutex<AccountState>,
    sign_in: Mutex<()>,
}

#[derive(Default)]
struct AccountState {
    session: Option<Session>,
    model: Option<String>,
}

struct Session {
    client_id: String,
    email: Option<String>,
    tokens: Tokens,
    expires_at: Instant,
    models: Vec<Model>,
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    refresh_token: Option<String>,
    id_token: Option<String>,
    scope: Option<String>,
    expires_in: u64,
}

#[derive(Clone, Deserialize, Serialize)]
struct Model {
    slug: String,
    display_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    supported_reasoning_levels: Option<Vec<ReasoningLevel>>,
    #[serde(skip_serializing, default)]
    visibility: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(untagged)]
enum ReasoningLevel {
    Named { effort: String },
    Simple(String),
}

#[derive(Serialize)]
pub struct AccountStatus {
    connected: bool,
    email: Option<String>,
    model: Option<String>,
    models: Vec<Model>,
}

#[cfg(windows)]
#[derive(Deserialize, Serialize)]
struct SavedSession {
    client_id: String,
    email: Option<String>,
    refresh_token: String,
    models: Vec<Model>,
    model: Option<String>,
}

impl ChatGptAccount {
    pub fn restore(_app: &AppHandle) -> Self {
        #[cfg(windows)]
        if let Ok(Some(saved)) = vault::load::<SavedSession>(_app) {
            let model = saved
                .model
                .filter(|slug| saved.models.iter().any(|entry| &entry.slug == slug));
            return Self {
                state: Mutex::new(AccountState {
                    model,
                    session: Some(Session {
                        client_id: saved.client_id,
                        email: saved.email,
                        tokens: Tokens {
                            access_token: String::new(),
                            refresh_token: Some(saved.refresh_token),
                            id_token: None,
                            scope: None,
                            expires_in: 0,
                        },
                        expires_at: Instant::now(),
                        models: saved.models,
                    }),
                }),
                sign_in: Mutex::new(()),
            };
        }
        Self::default()
    }
}

impl AccountState {
    fn persist(&self, _app: &AppHandle) -> Result<(), String> {
        #[cfg(windows)]
        match &self.session {
            Some(session) => vault::save(
                _app,
                &SavedSession {
                    client_id: session.client_id.clone(),
                    email: session.email.clone(),
                    refresh_token: session
                        .tokens
                        .refresh_token
                        .clone()
                        .ok_or("ChatGPT did not provide a refresh token.")?,
                    models: session.models.clone(),
                    model: self.model.clone(),
                },
            )?,
            None => vault::clear(_app)?,
        }
        Ok(())
    }

    fn status(&self) -> AccountStatus {
        AccountStatus {
            connected: self.session.is_some(),
            email: self
                .session
                .as_ref()
                .and_then(|session| session.email.clone()),
            model: self.model.clone(),
            models: self
                .session
                .as_ref()
                .map(|session| session.models.clone())
                .unwrap_or_default(),
        }
    }
}

fn random_value() -> Result<String, String> {
    let mut bytes = [0; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "Could not generate OAuth randomness.")?;
    Ok(BASE64.encode(bytes))
}

fn client() -> Result<Client, String> {
    Client::builder()
        .redirect(tauri_plugin_http::reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "Could not initialize the ChatGPT connection.".into())
}

async fn json<T: serde::de::DeserializeOwned>(
    response: Result<Response, tauri_plugin_http::reqwest::Error>,
) -> Result<T, String> {
    let response = response.map_err(|_| "Could not reach OpenAI.")?;
    if !response.status().is_success() {
        return Err(format!(
            "OpenAI returned HTTP {}.",
            response.status().as_u16()
        ));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|_| "Could not read the OpenAI response.")?;
    serde_json::from_slice(&bytes).map_err(|_| "OpenAI returned an invalid response.".into())
}

async fn exchange(client: &Client, fields: &[(&str, &str)]) -> Result<Tokens, String> {
    json(
        client
            .post(format!("{AUTH}/api/accounts/oauth/token"))
            .form(fields)
            .send()
            .await,
    )
    .await
}

fn has_plan(scope: Option<&str>) -> bool {
    scope
        .unwrap_or_default()
        .split_whitespace()
        .any(|value| value == PLAN_SCOPE)
}

#[derive(Deserialize)]
struct SigningKey {
    kid: String,
    kty: String,
    n: Option<String>,
    e: Option<String>,
}

#[derive(Deserialize)]
struct Identity {
    sub: String,
    iss: String,
    aud: serde_json::Value,
    nonce: String,
    exp: u64,
    email: Option<String>,
}

async fn validate_identity(
    client: &Client,
    token: &str,
    audience: &str,
    nonce: &str,
) -> Result<Identity, String> {
    #[derive(Deserialize)]
    struct Header {
        kid: String,
        alg: String,
    }
    #[derive(Deserialize)]
    struct Keys {
        keys: Vec<SigningKey>,
    }

    let invalid = || "OpenAI returned an invalid ID token.".to_string();
    let parts: Vec<_> = token.split('.').collect();
    let [header, claims, sig] = parts.as_slice() else {
        return Err(invalid());
    };
    let decode = |value: &str| BASE64.decode(value).map_err(|_| invalid());
    let info: Header = serde_json::from_slice(&decode(header)?).map_err(|_| invalid())?;
    if info.alg != "RS256" {
        return Err(invalid());
    }
    let keys: Keys = json(
        client
            .get(format!("{AUTH}/.well-known/jwks.json"))
            .send()
            .await,
    )
    .await?;
    let key = keys
        .keys
        .iter()
        .find(|key| key.kid == info.kid && key.kty == "RSA")
        .ok_or_else(invalid)?;
    let rsa = signature::RsaPublicKeyComponents {
        n: decode(key.n.as_deref().ok_or_else(invalid)?)?,
        e: decode(key.e.as_deref().ok_or_else(invalid)?)?,
    };
    rsa.verify(
        &signature::RSA_PKCS1_2048_8192_SHA256,
        format!("{header}.{claims}").as_bytes(),
        &decode(sig)?,
    )
    .map_err(|_| invalid())?;
    let identity: Identity = serde_json::from_slice(&decode(claims)?).map_err(|_| invalid())?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| invalid())?
        .as_secs();
    let audience_matches = identity.aud.as_str() == Some(audience)
        || identity
            .aud
            .as_array()
            .is_some_and(|values| values.len() == 1 && values[0].as_str() == Some(audience));
    if identity.iss != AUTH
        || !audience_matches
        || identity.nonce != nonce
        || identity.exp <= now
        || identity.sub.is_empty()
    {
        return Err(invalid());
    }
    Ok(identity)
}

fn show_callback_result(stream: &mut TcpStream, connected: bool) {
    let (state, icon, title, message, next) = if connected {
        (
            "connected",
            "✓",
            "ChatGPT connected",
            "Your ChatGPT plan is ready to use in Mocu.",
            "You can close this tab and return to Mocu.",
        )
    } else {
        (
            "failed",
            "!",
            "Connection incomplete",
            "Mocu couldn’t finish connecting your ChatGPT account.",
            "Return to Settings in Mocu to see what happened or try again.",
        )
    };
    let page = include_str!("chatgpt_callback.html")
        .replace("{{state}}", state)
        .replace("{{icon}}", icon)
        .replace("{{title}}", title)
        .replace("{{message}}", message)
        .replace("{{next}}", next);
    let _ = write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",
        page.len(),
        page
    );
}

fn callback(
    listener: TcpListener,
    redirect: &str,
    state: &str,
) -> Result<(TcpStream, String, String), String> {
    let deadline = Instant::now() + Duration::from_secs(180);
    listener
        .set_nonblocking(true)
        .map_err(|_| "Could not configure the sign-in listener.")?;
    while Instant::now() < deadline {
        let (mut stream, _) = match listener.accept() {
            Ok(connection) => connection,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            Err(_) => return Err("The ChatGPT sign-in listener stopped.".into()),
        };
        use std::io::Read;
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let mut line = String::new();
        let _ = BufReader::new((&stream).take(8192)).read_line(&mut line);
        let mut request = line.split_whitespace();
        let url = match (request.next(), request.next()) {
            (Some("GET"), Some(target)) if target.starts_with("/auth/callback?") => Url::parse(
                &format!("{}?{}", redirect, &target["/auth/callback?".len()..]),
            )
            .ok(),
            _ => None,
        };
        let Some(url) = url else { continue };
        let fields: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        if fields.get("state").map(String::as_str) != Some(state) {
            let _ = stream.write_all(
                b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
            );
            continue;
        }
        if fields.contains_key("error") {
            show_callback_result(&mut stream, false);
            return Err("ChatGPT sign-in or plan access was declined.".into());
        }
        let code = fields
            .get("code")
            .filter(|code| !code.is_empty())
            .ok_or_else(|| {
                show_callback_result(&mut stream, false);
                "Missing authorization code."
            })?;
        let client_id = fields
            .get("client_id")
            .filter(|id| id.starts_with("oaiapp_"))
            .ok_or_else(|| {
                show_callback_result(&mut stream, false);
                "Missing ChatGPT client registration."
            })?;
        return Ok((stream, code.clone(), client_id.clone()));
    }
    Err("ChatGPT sign-in timed out. Try again in Settings.".into())
}

fn host_id(app: &AppHandle) -> Result<String, String> {
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "Could not find Mocu's data directory.")?;
    let path = directory.join("chatgpt-host-id");
    match std::fs::read_to_string(&path) {
        Ok(id) => Ok(id),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            std::fs::create_dir_all(directory)
                .map_err(|_| "Could not create Mocu's data directory.")?;
            let id = format!("urn:uuid:{}", uuid::Uuid::new_v4());
            std::fs::write(path, &id)
                .map_err(|_| "Could not save Mocu's ChatGPT host identifier.")?;
            Ok(id)
        }
        Err(_) => Err("Could not read Mocu's ChatGPT host identifier.".into()),
    }
}

#[tauri::command]
pub async fn chatgpt_sign_in(
    app: AppHandle,
    account: State<'_, ChatGptAccount>,
) -> Result<AccountStatus, String> {
    let _attempt = account
        .sign_in
        .try_lock()
        .map_err(|_| "ChatGPT sign-in is already in progress.")?;
    {
        let state = account.state.lock().await;
        if state.session.is_some() {
            return Ok(state.status());
        }
    }
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|_| "Could not start the ChatGPT sign-in listener.")?;
    let port = listener
        .local_addr()
        .map_err(|_| "Could not find the ChatGPT callback port.")?
        .port();
    let redirect = format!("http://127.0.0.1:{port}/auth/callback");
    let state = random_value()?;
    let nonce = random_value()?;
    let verifier = random_value()?;
    let challenge = BASE64.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = Url::parse(&format!("{AUTH}/api/accounts/authorize"))
        .map_err(|_| "Invalid OpenAI authorization URL.")?;
    url.query_pairs_mut().extend_pairs([
        ("client_id", "dynamic_agent_client"),
        ("agent_name_hint", "Mocu"),
        ("ext_agent_host_id", &host_id(&app)?),
        ("response_type", "code"),
        ("redirect_uri", &redirect),
        (
            "scope",
            "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        ),
        ("resource", API),
        ("state", &state),
        ("nonce", &nonce),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
    ]);
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Could not open the sign-in page.")?;
    let callback_uri = redirect.clone();
    let (mut stream, code, client_id) =
        tauri::async_runtime::spawn_blocking(move || callback(listener, &callback_uri, &state))
            .await
            .map_err(|_| "The sign-in listener stopped.")??;
    let result = async {
        let client = client()?;
        let tokens = exchange(
            &client,
            &[
                ("grant_type", "authorization_code"),
                ("client_id", &client_id),
                ("code", &code),
                ("code_verifier", &verifier),
                ("redirect_uri", &redirect),
                ("resource", API),
            ],
        )
        .await?;
        let expires_at = Instant::now() + Duration::from_secs(tokens.expires_in.min(86400));
        let identity = validate_identity(
            &client,
            tokens
                .id_token
                .as_deref()
                .ok_or("OpenAI did not return an ID token.")?,
            &client_id,
            &nonce,
        )
        .await?;
        if !has_plan(tokens.scope.as_deref()) {
            return Err("Authorize ChatGPT plan usage to continue.".into());
        }
        #[derive(Deserialize)]
        struct ModelList {
            models: Vec<Model>,
        }
        let response: ModelList = json(
            client
                .get(format!("{API}/models"))
                .bearer_auth(&tokens.access_token)
                .send()
                .await,
        )
        .await?;
        let models: Vec<_> = response
            .models
            .into_iter()
            .filter(|model| model.visibility == "list")
            .collect();
        if models.is_empty() {
            return Err("This ChatGPT account has no models available for Mocu.".into());
        }
        let mut account = account.state.lock().await;
        account.model = models.first().map(|model| model.slug.clone());
        account.session = Some(Session {
            client_id,
            email: identity.email,
            tokens,
            expires_at,
            models,
        });
        if let Err(error) = account.persist(&app) {
            *account = AccountState::default();
            return Err(error);
        }
        Ok(account.status())
    }
    .await;
    show_callback_result(&mut stream, result.is_ok());
    result
}

#[tauri::command]
pub async fn chatgpt_status(account: State<'_, ChatGptAccount>) -> Result<AccountStatus, String> {
    Ok(account.state.lock().await.status())
}

#[tauri::command]
pub async fn chatgpt_select_model(
    app: AppHandle,
    account: State<'_, ChatGptAccount>,
    model: Option<String>,
) -> Result<AccountStatus, String> {
    let mut account = account
        .state
        .try_lock()
        .map_err(|_| "A ChatGPT operation is already in progress.")?;
    if let Some(model) = model.as_ref() {
        let session = account
            .session
            .as_ref()
            .ok_or("Connect a ChatGPT account first.")?;
        if !session.models.iter().any(|item| &item.slug == model) {
            return Err("This model is unavailable for your ChatGPT account.".into());
        }
    }
    let previous = std::mem::replace(&mut account.model, model);
    if let Err(error) = account.persist(&app) {
        account.model = previous;
        return Err(error);
    }
    Ok(account.status())
}

#[tauri::command]
pub async fn chatgpt_sign_out(
    app: AppHandle,
    account: State<'_, ChatGptAccount>,
) -> Result<AccountStatus, String> {
    let _attempt = account
        .sign_in
        .try_lock()
        .map_err(|_| "ChatGPT sign-in is in progress.")?;
    let mut account = account
        .state
        .try_lock()
        .map_err(|_| "A ChatGPT operation is already in progress.")?;
    let empty = AccountState::default();
    empty.persist(&app)?;
    *account = empty;
    Ok(account.status())
}

#[tauri::command]
pub async fn chatgpt_access_token(
    app: AppHandle,
    account: State<'_, ChatGptAccount>,
    model: String,
) -> Result<String, String> {
    let mut account = account.state.lock().await;
    if account.model.is_none() {
        return Err("The model connection changed. Start the request again.".into());
    }
    let session = account
        .session
        .as_mut()
        .ok_or("Connect ChatGPT in Settings.")?;
    if !session.models.iter().any(|entry| entry.slug == model) {
        return Err("This model is unavailable for your ChatGPT account.".into());
    }
    if session.expires_at <= Instant::now() + Duration::from_secs(60) {
        let refresh_token = session
            .tokens
            .refresh_token
            .as_deref()
            .ok_or("Reconnect ChatGPT in Settings.")?;
        let mut tokens = exchange(
            &client()?,
            &[
                ("grant_type", "refresh_token"),
                ("client_id", &session.client_id),
                ("refresh_token", refresh_token),
                ("resource", API),
            ],
        )
        .await
        .map_err(|error| format!("{error} If it persists, reconnect ChatGPT in Settings."))?;
        if tokens.scope.is_some() && !has_plan(tokens.scope.as_deref()) {
            return Err("ChatGPT plan access has been revoked. Reconnect in Settings.".into());
        }
        if tokens.refresh_token.is_none() {
            tokens.refresh_token = session.tokens.refresh_token.take();
        }
        session.expires_at = Instant::now() + Duration::from_secs(tokens.expires_in.min(86400));
        session.tokens = tokens;
        let token = session.tokens.access_token.clone();
        account.persist(&app)?;
        return Ok(token);
    }
    Ok(session.tokens.access_token.clone())
}
