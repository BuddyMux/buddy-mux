use buddymux_runtime::{EntityId, RuntimeAssembly};
use std::{
    fs,
    path::PathBuf,
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use tauri::{App, Manager, WebviewWindow};

struct SmokeDirectory(PathBuf);

impl Drop for SmokeDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let directory =
        std::env::temp_dir().join(format!("buddymux-ipc-console-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&directory)?;
    let directory = SmokeDirectory(directory);
    let runtime = RuntimeAssembly::open(directory.0.join("operations.db"));
    runtime
        .operations()
        .create(EntityId::new("ipc-console-fixture").unwrap())
        .map_err(|error| {
            std::io::Error::other(format!("could not seed Operation fixture: {error:?}"))
        })?;
    if !app.manage(runtime) {
        return Err(std::io::Error::other("smoke runtime was already initialized").into());
    }
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| std::io::Error::other("main WebView not found"))?;
    let expected_url = app
        .config()
        .build
        .dev_url
        .clone()
        .ok_or_else(|| std::io::Error::other("smoke run requires Tauri dev URL"))?;
    let handle = app.handle().clone();
    thread::spawn(move || {
        let status = match run(&window, &expected_url) {
            Ok(report) => {
                println!("NATIVE IPC CONSOLE {report}");
                if report["ok"] == true { 0 } else { 1 }
            }
            Err(error) => {
                eprintln!("NATIVE IPC CONSOLE FAILED: {error}");
                1
            }
        };
        drop(directory);
        handle.exit(status);
    });
    Ok(())
}

fn evaluate(
    window: &WebviewWindow,
    script: &str,
) -> Result<Option<String>, Box<dyn std::error::Error>> {
    let (tx, rx) = mpsc::channel();
    window.eval_with_callback(script, move |result| {
        let _ = tx.send(result);
    })?;
    match rx.recv_timeout(Duration::from_secs(5)) {
        Ok(value) => Ok(Some(value)),
        Err(mpsc::RecvTimeoutError::Disconnected) => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn run(
    window: &WebviewWindow,
    expected_url: &tauri::Url,
) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        let ready = window.url()? == *expected_url
            && evaluate(
                window,
                "Boolean(document.querySelector('[data-dev-ipc-launch]'))",
            )?
            .as_deref()
                == Some("true");
        if ready {
            break;
        }
        if Instant::now() >= deadline {
            return Err("developer entry did not load in the native WebView".into());
        }
        thread::sleep(Duration::from_millis(100));
    }
    window.eval(include_str!("ipc_console_smoke.js"))?;
    loop {
        let value = evaluate(
            window,
            "document.documentElement.getAttribute('data-native-ipc-smoke')",
        )?;
        if let Some(value) = value
            && let Ok(report) = serde_json::from_str::<serde_json::Value>(&value)
        {
            if let Some(text) = report.as_str() {
                return Ok(serde_json::from_str(text)?);
            }
            if report.is_object() {
                return Ok(report);
            }
        }
        if Instant::now() >= deadline {
            return Err("native WebView did not publish a smoke report".into());
        }
        thread::sleep(Duration::from_millis(100));
    }
}
