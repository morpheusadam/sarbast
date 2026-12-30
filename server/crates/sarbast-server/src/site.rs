//! Accounts from Sarbast's own site. Off unless `SARBAST_SITE_URL` is set: then the sign-in page sends
//! new people to the site, and a site account opens this server too. The password goes from here to
//! the site and nowhere else; the page itself never talks to another address.

use std::time::Duration;

use axum::Router;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use serde_json::{Value, json};

/// The site's address, without the last slash.
pub fn url_from_env() -> Option<String> {
    let url = std::env::var("SARBAST_SITE_URL").ok()?;
    let url = url.trim().trim_end_matches('/');
    (url.starts_with("https://") || url.starts_with("http://")).then(|| url.to_string())
}

pub fn router(site: Option<String>) -> Router {
    Router::new()
        .route("/api/v1/site", get(about))
        .route(
            "/api/v1/site/login",
            post(login).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .with_state(site)
}

async fn about(State(site): State<Option<String>>) -> Response {
    axum::Json(json!({ "url": site })).into_response()
}

fn problem(status: StatusCode, code: &str) -> Response {
    let body = json!({ "status": status.as_u16(), "code": code });
    (status, axum::Json(body)).into_response()
}

/// 200 with the account's name when the site knows this name and password.
async fn login(
    State(site): State<Option<String>>,
    axum::Json(sent): axum::Json<Value>,
) -> Response {
    let Some(site) = site else {
        return problem(StatusCode::NOT_FOUND, "site.off");
    };
    match ask(&site, &sent["username"], &sent["password"]).await {
        Ok((200, answer)) if answer["username"].is_string() => {
            axum::Json(json!({ "username": answer["username"] })).into_response()
        }
        Ok((400 | 401, _)) => problem(StatusCode::UNAUTHORIZED, "auth.invalid_credentials"),
        Ok((429, _)) => problem(StatusCode::TOO_MANY_REQUESTS, "site.too_many"),
        Ok((status, _)) => {
            tracing::warn!(status, "the site gave no usable answer");
            problem(StatusCode::BAD_GATEWAY, "site.unreachable")
        }
        Err(e) => {
            tracing::warn!(error = %e, "could not reach the site");
            problem(StatusCode::BAD_GATEWAY, "site.unreachable")
        }
    }
}

fn install_tls() {
    // reqwest comes without a TLS backend; an error means one is already installed
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
}

async fn ask(site: &str, username: &Value, password: &Value) -> reqwest::Result<(u16, Value)> {
    install_tls();
    let answer = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        // a redirect could carry the password to another address
        .redirect(reqwest::redirect::Policy::none())
        .build()?
        .post(format!("{site}/api/login"))
        .json(&json!({ "username": username, "password": password }))
        .send()
        .await?;
    let status = answer.status().as_u16();
    Ok((status, answer.json().await.unwrap_or_default()))
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn serve(router: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await });
        url
    }

    async fn sign_in(server: &str, password: &str) -> (u16, Value) {
        install_tls();
        let r = reqwest::Client::new()
            .post(format!("{server}/api/v1/site/login"))
            .json(&json!({ "username": "shop_one", "password": password }))
            .send()
            .await
            .unwrap();
        (r.status().as_u16(), r.json().await.unwrap())
    }

    #[tokio::test]
    async fn the_site_decides_and_a_silent_site_is_not_a_wrong_password() {
        let site = Router::new().route(
            "/api/login",
            post(|axum::Json(b): axum::Json<Value>| async move {
                if b["password"] == "right" {
                    axum::Json(json!({ "username": b["username"], "licence": null }))
                        .into_response()
                } else {
                    (
                        StatusCode::UNAUTHORIZED,
                        axum::Json(json!({ "error": "login" })),
                    )
                        .into_response()
                }
            }),
        );
        let server = serve(router(Some(serve(site).await))).await;
        let (status, body) = sign_in(&server, "right").await;
        assert_eq!((status, &body["username"]), (200, &json!("shop_one")));
        assert_eq!(sign_in(&server, "wrong").await.0, 401);

        // port 9 answers nobody
        let lost = serve(router(Some("http://127.0.0.1:9".into()))).await;
        let (status, body) = sign_in(&lost, "right").await;
        assert_eq!((status, &body["code"]), (502, &json!("site.unreachable")));

        let off = serve(router(None)).await;
        assert_eq!(sign_in(&off, "right").await.0, 404);
    }
}
