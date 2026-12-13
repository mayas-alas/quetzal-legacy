// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors

use std::{collections::VecDeque, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderName, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::Html,
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use tokio::{net::TcpListener, process::Command, sync::Mutex};
use tower_http::services::ServeDir;
use unkernel_rs::{ExecOptions, Vm, VmConfig};

#[derive(Clone, Deserialize, PartialEq, Serialize)]
struct Node {
    node: String,
    #[serde(default)]
    quorate: Option<bool>,
    #[serde(default)]
    members: Option<usize>,
    #[serde(default)]
    online: Vec<String>,
    error: Option<String>,
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
struct Quorum {
    ok: bool,
    cluster: String,
    nodes: Vec<Node>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
enum Session {
    Booting,
    Ready { kernel: String, boot_ms: u64 },
    Unavailable { message: String },
}

#[derive(Clone, Serialize)]
struct Event {
    at: u64,
    message: String,
}

#[derive(Clone, Serialize)]
struct Dashboard {
    cluster: Option<Quorum>,
    cluster_error: Option<String>,
    session: Session,
    checked_at: Option<u64>,
    events: VecDeque<Event>,
}

impl Dashboard {
    fn event(&mut self, message: impl Into<String>) {
        self.events.push_front(Event {
            at: now(),
            message: message.into(),
        });
        self.events.truncate(24);
    }
}

#[derive(Clone)]
struct App {
    dashboard: Arc<Mutex<Dashboard>>,
    guest: Arc<Mutex<Option<Vm>>>,
}

fn now() -> u64 {
    std::time::SystemTime::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_secs()
}

async fn read_quorum() -> Result<Quorum, String> {
    let mut command = Command::new("node");
    command
        .args(["cli/gnx.mjs", "cluster", "quorum"])
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(35), command.output())
        .await
        .map_err(|_| "La lectura de PVE agotó el tiempo de espera".to_owned())?
        .map_err(|error| format!("No se pudo ejecutar GNX: {error}"))?;

    // GNX returns JSON even when quorum is missing (exit 1).
    let mut quorum: Quorum = serde_json::from_slice(&output.stdout).map_err(|_| {
        let detail = String::from_utf8_lossy(&output.stderr);
        if detail.trim().is_empty() {
            "GNX no devolvió un estado de quórum válido".to_owned()
        } else {
            detail.trim().to_owned()
        }
    })?;
    for node in &mut quorum.nodes {
        node.online.sort_unstable();
    }
    Ok(quorum)
}

async fn sample_cluster(app: App) {
    loop {
        let result = read_quorum().await;
        let mut dashboard = app.dashboard.lock().await;
        dashboard.checked_at = Some(now());
        match result {
            Ok(cluster) => {
                if dashboard.cluster.as_ref() != Some(&cluster) {
                    let message = if cluster.ok {
                        "Quórum confirmado desde ambos nodos"
                    } else {
                        "Quórum de dos nodos sin confirmar"
                    };
                    dashboard.event(format!("{}: {message}", cluster.cluster));
                }
                dashboard.cluster = Some(cluster);
                dashboard.cluster_error = None;
            }
            Err(error) => {
                if dashboard.cluster_error.as_ref() != Some(&error) {
                    dashboard.event("PVE: lectura del clúster no disponible");
                }
                dashboard.cluster = None;
                dashboard.cluster_error = Some(error);
            }
        }
        drop(dashboard);
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}

fn boot_guest() -> Result<(Vm, Session), String> {
    let vm = Vm::boot(VmConfig::default()).map_err(|error| format!("{error:#}"))?;
    let kernel = run_guest(&vm, GuestCommand::Kernel)?;
    if kernel.exit_code != Some(0) {
        return Err(format!("uname -a falló: {}", kernel.stderr));
    }
    let session = Session::Ready {
        kernel: kernel.stdout.trim().to_owned(),
        boot_ms: vm.timings().total_boot_ms,
    };
    Ok((vm, session))
}

async fn start_guest(app: App) {
    let result = tokio::task::spawn_blocking(boot_guest)
        .await
        .map_err(|error| error.to_string())
        .and_then(|result| result);
    match result {
        Ok((vm, session)) => {
            *app.guest.lock().await = Some(vm);
            let mut dashboard = app.dashboard.lock().await;
            dashboard.session = session;
            dashboard.event("Linux listo en Wasmtime");
        }
        Err(message) => {
            let mut dashboard = app.dashboard.lock().await;
            dashboard.session = Session::Unavailable { message };
            dashboard.event("El invitado Linux no pudo arrancar");
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum GuestCommand {
    Kernel,
    Uptime,
    Distro,
}

impl GuestCommand {
    fn shell(&self) -> &'static str {
        match self {
            Self::Kernel => "uname -a",
            Self::Uptime => "uptime",
            Self::Distro => "cat /etc/os-release",
        }
    }
}

#[derive(Serialize)]
struct GuestOutput {
    stdout: String,
    stderr: String,
    exit_code: Option<i32>,
}

fn run_guest(vm: &Vm, command: GuestCommand) -> Result<GuestOutput, String> {
    let mut options = ExecOptions::shell(command.shell());
    options.timeout_ms = Some(5_000);
    let result = vm.exec(&options).map_err(|error| format!("{error:#}"))?;
    Ok(GuestOutput {
        stdout: result.stdout_lossy(),
        stderr: result.stderr_lossy(),
        exit_code: result.exit_code,
    })
}

async fn guest_command(
    State(app): State<App>,
    Json(command): Json<GuestCommand>,
) -> Result<Json<GuestOutput>, (StatusCode, String)> {
    let guest = app
        .guest
        .try_lock_owned()
        .map_err(|_| (StatusCode::TOO_MANY_REQUESTS, "Invitado ocupado".into()))?;
    let name = command.shell();
    let output = tokio::task::spawn_blocking(move || {
        let vm = guest.as_ref().ok_or((
            StatusCode::SERVICE_UNAVAILABLE,
            "El invitado no está listo".into(),
        ))?;
        run_guest(vm, command).map_err(|error| (StatusCode::BAD_GATEWAY, error))
    })
    .await
    .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))??;
    let outcome = if output.exit_code == Some(0) {
        "OK"
    } else {
        "falló"
    };
    app.dashboard
        .lock()
        .await
        .event(format!("Wasmtime · {name} · {outcome}"));
    Ok(Json(output))
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:8787").await?;
    let app = App {
        dashboard: Arc::new(Mutex::new(Dashboard {
            cluster: None,
            cluster_error: None,
            session: Session::Booting,
            checked_at: None,
            events: VecDeque::new(),
        })),
        guest: Arc::new(Mutex::new(None)),
    };
    app.dashboard
        .lock()
        .await
        .event("Arrancando Linux en Wasmtime");
    tokio::spawn(sample_cluster(app.clone()));
    tokio::spawn(start_guest(app.clone()));
    let vuelo = Router::new()
        .nest_service("/vuelo", ServeDir::new("web/dist"))
        .layer(middleware::from_fn(
            |request: axum::extract::Request, next: Next| async move {
                let mut response = next.run(request).await;
                for (header, value) in [
                    ("cross-origin-opener-policy", "same-origin"),
                    ("cross-origin-embedder-policy", "require-corp"),
                    ("cross-origin-resource-policy", "same-origin"),
                ] {
                    response.headers_mut().insert(
                        HeaderName::from_static(header),
                        HeaderValue::from_static(value),
                    );
                }
                response
            },
        ));
    let router = Router::new()
        .route("/", get(|| async { Html(include_str!("desktop.html")) }))
        .merge(vuelo)
        .route(
            "/api/status",
            get(|State(app): State<App>| async move { Json(app.dashboard.lock().await.clone()) }),
        )
        .route("/api/guest", post(guest_command))
        .with_state(app);
    println!("GNX Desktop: http://{}", listener.local_addr()?);
    axum::serve(listener, router).await
}
