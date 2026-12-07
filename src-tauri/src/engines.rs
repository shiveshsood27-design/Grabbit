use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tokio::process::Command;
use tokio::sync::Mutex;

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x08000000;

const TWELVE_HOURS_SECS: u64 = 12 * 60 * 60;
const USER_AGENT: &str = "Grabbit-App";
const YT_DLP_RELEASE_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
const FFMPEG_ESSENTIALS_URL: &str =
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";

pub const ENGINE_BINARIES: [&str; 4] = ["yt-dlp.exe", "ffmpeg.exe", "ffprobe.exe", "magick.exe"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineStatusEvent {
    pub engine: String,
    pub stage: String,
    pub message: String,
    pub progress: Option<f64>,
    #[serde(rename = "downloadedBytes")]
    pub downloaded_bytes: Option<u64>,
    #[serde(rename = "totalBytes")]
    pub total_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VersionsFile {
    pub yt_dlp: String,
    pub ffmpeg_tag: String,
    pub ffmpeg_version: String,
    pub imagemagick: String,
    pub last_checked: u64,
}

impl Default for VersionsFile {
    fn default() -> Self {
        Self {
            yt_dlp: String::new(),
            ffmpeg_tag: String::new(),
            ffmpeg_version: String::new(),
            imagemagick: String::new(),
            last_checked: 0,
        }
    }
}

#[derive(Clone)]
pub struct EngineManager {
    pub initialized: Arc<AtomicBool>,
    pub update_lock: Arc<Mutex<()>>,
    pub status: Arc<RwLock<Option<EngineStatusEvent>>>,
}

impl Default for EngineManager {
    fn default() -> Self {
        Self {
            initialized: Arc::new(AtomicBool::new(false)),
            update_lock: Arc::new(Mutex::new(())),
            status: Arc::new(RwLock::new(None)),
        }
    }
}

fn emit_engine_status(
    app: &AppHandle,
    manager: Option<&EngineManager>,
    engine: &str,
    stage: &str,
    message: impl Into<String>,
    progress: Option<f64>,
    downloaded_bytes: Option<u64>,
    total_bytes: Option<u64>,
) {
    let event = EngineStatusEvent {
        engine: engine.to_string(),
        stage: stage.to_string(),
        message: message.into(),
        progress,
        downloaded_bytes,
        total_bytes,
    };
    if let Some(mgr) = manager {
        if let Ok(mut guard) = mgr.status.write() {
            *guard = Some(event.clone());
        }
    }
    let _ = app.emit("engine-status", &event);
}

pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Resolves the active writable engine binary directory: `%LocalAppData%\Grabbit\bin\`
/// (creating it if missing) so `grabbit.exe` works from any install location without
/// requiring write permissions in `Program Files`.
pub fn writable_bin_dir(app: &AppHandle) -> PathBuf {
    let dir = {
        #[cfg(windows)]
        {
            if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
                PathBuf::from(local_app_data).join("Grabbit").join("bin")
            } else if let Ok(local_dir) = app.path().app_local_data_dir() {
                local_dir.join("bin")
            } else {
                PathBuf::from("bin")
            }
        }
        #[cfg(not(windows))]
        {
            if let Ok(local_dir) = app.path().app_local_data_dir() {
                local_dir.join("bin")
            } else {
                PathBuf::from("bin")
            }
        }
    };
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn versions_json_path(app: &AppHandle) -> PathBuf {
    writable_bin_dir(app).join("versions.json")
}

pub fn read_versions(app: &AppHandle) -> VersionsFile {
    let path = versions_json_path(app);
    if let Ok(content) = std::fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<VersionsFile>(&content) {
            return parsed;
        }
    }
    VersionsFile::default()
}

pub fn write_versions(app: &AppHandle, versions: &VersionsFile) -> Result<(), String> {
    let path = versions_json_path(app);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create bin dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(versions)
        .map_err(|e| format!("Failed to serialize versions.json: {e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("Failed to write versions.json: {e}"))
}

fn is_valid_binary_file(path: &Path) -> bool {
    path.is_file()
        && std::fs::metadata(path)
            .map(|m| m.len() > 0)
            .unwrap_or(false)
}

/// Fast local fallback: checks for a valid binary in a sibling `bin\` folder
/// next to the running executable.
fn find_sibling_bin_binary(exe_name: &str) -> Option<PathBuf> {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(parent) = exe_path.parent() {
            let candidate = parent.join("bin").join(exe_name);
            if is_valid_binary_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

pub fn binary_filename(name: &str) -> String {
    if cfg!(windows) {
        if name.ends_with(".exe") {
            name.to_string()
        } else {
            format!("{name}.exe")
        }
    } else {
        name.trim_end_matches(".exe").to_string()
    }
}

/// Resolves an engine binary in priority order:
/// 1. `%LocalAppData%\Grabbit\bin\`
/// 2. Sibling `bin\` next to the executable
/// 3. System `PATH`
pub fn resolve_binary(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let exe_name = binary_filename(name);

    let writable = writable_bin_dir(app).join(&exe_name);
    if is_valid_binary_file(&writable) {
        return Some(writable);
    }

    if let Some(sibling) = find_sibling_bin_binary(&exe_name) {
        return Some(sibling);
    }

    which::which(&exe_name)
        .or_else(|_| which::which(name))
        .ok()
}

fn cleanup_old_files(bin_dir: &Path) {
    if let Ok(entries) = std::fs::read_dir(bin_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
                    if ext.eq_ignore_ascii_case("old") {
                        let _ = std::fs::remove_file(&path);
                    }
                }
            }
        }
    }
}

pub async fn query_yt_dlp_version(bin: &Path) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("--version");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

pub async fn query_ffmpeg_version(bin: &Path) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("-version");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let first_line = text.lines().next().unwrap_or("").trim();
    // e.g. "ffmpeg version N-118000-g... Copyright ..." or "ffmpeg version 7.1-essentials..."
    let parts: Vec<&str> = first_line.split_whitespace().collect();
    if parts.len() >= 3 && parts[0].eq_ignore_ascii_case("ffmpeg") {
        Some(parts[2].to_string())
    } else if !first_line.is_empty() {
        Some(first_line.to_string())
    } else {
        None
    }
}

pub async fn query_magick_version(bin: &Path) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("-version");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let first_line = text.lines().next().unwrap_or("").trim();
    // e.g. "Version: ImageMagick 7.1.1-43 Q16-HDRI x64 ..."
    let re = Regex::new(r"ImageMagick\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9]+)?)").ok()?;
    if let Some(caps) = re.captures(first_line) {
        return Some(caps[1].to_string());
    }
    if !first_line.is_empty() {
        Some(first_line.to_string())
    } else {
        None
    }
}

fn is_source_newer(src: &Path, dest: &Path) -> bool {
    let Ok(src_meta) = std::fs::metadata(src) else {
        return false;
    };
    let Ok(dest_meta) = std::fs::metadata(dest) else {
        return true;
    };
    match (src_meta.modified(), dest_meta.modified()) {
        (Ok(s), Ok(d)) => s > d,
        _ => false,
    }
}

/// Ensures `%LocalAppData%\Grabbit\bin\` contains all required media engines:
/// 1. Copies valid binaries from a sibling `bin\` folder next to the executable as a fast local fallback.
/// 2. Automatically downloads any missing official Windows x64 binaries (`yt-dlp.exe`,
///    `ffmpeg.exe` + `ffprobe.exe` from gyan.dev `ffmpeg-release-essentials.zip`, and `magick.exe`),
///    emitting `engine-status` progress events and updating `EngineManager.status`.
/// 3. Queries actual installed versions directly from the `.exe` files and writes `versions.json`.
pub async fn init_engines(app: &AppHandle, manager: &EngineManager) -> VersionsFile {
    let _guard = manager.update_lock.lock().await;

    let bin_dir = writable_bin_dir(app);
    let _ = std::fs::create_dir_all(&bin_dir);

    let all_present = ENGINE_BINARIES
        .iter()
        .all(|exe| is_valid_binary_file(&bin_dir.join(exe)));
    if manager.initialized.load(Ordering::SeqCst) && all_present {
        return read_versions(app);
    }

    cleanup_old_files(&bin_dir);
    emit_engine_status(
        app,
        Some(manager),
        "all",
        "checking",
        "Checking media engines in %LocalAppData%\\Grabbit\\bin\\...",
        None,
        None,
        None,
    );

    // 1. Fast local fallback: copy valid binaries from sibling `bin\` next to grabbit.exe
    for exe_name in ENGINE_BINARIES {
        let dest = bin_dir.join(exe_name);
        if let Some(src) = find_sibling_bin_binary(exe_name) {
            if !is_valid_binary_file(&dest) || is_source_newer(&src, &dest) {
                emit_engine_status(
                    app,
                    Some(manager),
                    exe_name.trim_end_matches(".exe"),
                    "copying",
                    format!("Copying local {exe_name} into Grabbit engine folder..."),
                    None,
                    None,
                    None,
                );
                let _ = std::fs::copy(&src, &dest);
            }
        }
    }

    // 2. Auto-download any missing official Windows x64 binaries into %LocalAppData%\Grabbit\bin\
    if !is_valid_binary_file(&bin_dir.join("yt-dlp.exe")) {
        if let Err(err) = download_yt_dlp(app, Some(manager)).await {
            emit_engine_status(
                app,
                Some(manager),
                "yt-dlp",
                "error",
                format!("Failed to download yt-dlp.exe: {err}"),
                None,
                None,
                None,
            );
        }
    }

    if !is_valid_binary_file(&bin_dir.join("ffmpeg.exe"))
        || !is_valid_binary_file(&bin_dir.join("ffprobe.exe"))
    {
        if let Err(err) = download_ffmpeg_essentials(app, Some(manager)).await {
            // Fallback to BtbN GitHub release if gyan.dev essentials archive fails
            if let Err(fallback_err) = update_ffmpeg_with_progress(app, Some(manager)).await {
                emit_engine_status(
                    app,
                    Some(manager),
                    "ffmpeg",
                    "error",
                    format!("Failed to download FFmpeg: {err} (fallback: {fallback_err})"),
                    None,
                    None,
                    None,
                );
            }
        }
    }

    if !is_valid_binary_file(&bin_dir.join("magick.exe")) {
        if let Err(err) = update_imagemagick_with_progress(app, Some(manager)).await {
            emit_engine_status(
                app,
                Some(manager),
                "magick",
                "error",
                format!("Failed to download ImageMagick: {err}"),
                None,
                None,
                None,
            );
        }
    }

    // 3. Query installed versions from the active binaries and persist versions.json
    let mut versions = read_versions(app);

    if let Some(yt) = resolve_binary(app, "yt-dlp") {
        if let Some(ver) = query_yt_dlp_version(&yt).await {
            versions.yt_dlp = ver;
        }
    }
    if let Some(ff) = resolve_binary(app, "ffmpeg") {
        if let Some(ver) = query_ffmpeg_version(&ff).await {
            versions.ffmpeg_version = ver;
        }
    }
    if let Some(mg) = resolve_binary(app, "magick") {
        if let Some(ver) = query_magick_version(&mg).await {
            versions.imagemagick = ver;
        }
    }

    let _ = write_versions(app, &versions);
    manager.initialized.store(true, Ordering::SeqCst);
    emit_engine_status(
        app,
        Some(manager),
        "all",
        "ready",
        "Media engines ready",
        Some(100.0),
        None,
        None,
    );
    versions
}

/// Re-queries all three engine binaries (`--version` / `-version`) and persists `versions.json`.
pub async fn refresh_installed_versions(app: &AppHandle) -> VersionsFile {
    let mut versions = read_versions(app);
    if let Some(yt) = resolve_binary(app, "yt-dlp") {
        if let Some(ver) = query_yt_dlp_version(&yt).await {
            versions.yt_dlp = ver;
        }
    }
    if let Some(ff) = resolve_binary(app, "ffmpeg") {
        if let Some(ver) = query_ffmpeg_version(&ff).await {
            versions.ffmpeg_version = ver;
        }
    }
    if let Some(mg) = resolve_binary(app, "magick") {
        if let Some(ver) = query_magick_version(&mg).await {
            versions.imagemagick = ver;
        }
    }
    versions.last_checked = now_unix_secs();
    let _ = write_versions(app, &versions);
    versions
}

fn atomic_swap_binary(target: &Path, new_bytes: &[u8]) -> Result<(), String> {
    let tmp_path = target.with_extension("exe.new");
    let old_path = target.with_extension("exe.old");

    std::fs::write(&tmp_path, new_bytes)
        .map_err(|e| format!("Failed to write temp binary {}: {e}", tmp_path.display()))?;

    if old_path.exists() {
        let _ = std::fs::remove_file(&old_path);
    }

    if target.exists() {
        std::fs::rename(target, &old_path)
            .map_err(|e| format!("Failed to move old binary {}: {e}", target.display()))?;
    }

    if let Err(e) = std::fs::rename(&tmp_path, target) {
        // Rollback if possible
        if old_path.exists() && !target.exists() {
            let _ = std::fs::rename(&old_path, target);
        }
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("Failed to activate new binary {}: {e}", target.display()));
    }

    // Best-effort cleanup of .old file (if still locked, next startup will delete it)
    let _ = std::fs::remove_file(&old_path);
    Ok(())
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(std::time::Duration::from_secs(30))
        .timeout(std::time::Duration::from_secs(600))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))
}

async fn download_bytes_with_progress(
    client: &reqwest::Client,
    url: &str,
    app: &AppHandle,
    manager: Option<&EngineManager>,
    engine: &str,
    label: &str,
) -> Result<Vec<u8>, String> {
    emit_engine_status(
        app,
        manager,
        engine,
        "downloading",
        format!("Downloading {label}..."),
        Some(0.0),
        Some(0),
        None,
    );

    let mut resp = client
        .get(url)
        .header("User-Agent", USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Failed to download {label}: {e}"))?
        .error_for_status()
        .map_err(|e| format!("{label} download HTTP error: {e}"))?;

    let total = resp.content_length();
    let mut data = match total {
        Some(len) => Vec::with_capacity(len as usize),
        None => Vec::new(),
    };
    let mut downloaded: u64 = 0;
    let mut last_reported_pct: f64 = -1.0;
    let mut last_reported_bytes: u64 = 0;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Failed while reading {label}: {e}"))?
    {
        data.extend_from_slice(&chunk);
        downloaded += chunk.len() as u64;

        let pct = total
            .filter(|&t| t > 0)
            .map(|t| ((downloaded as f64 / t as f64) * 100.0).min(100.0));

        let should_emit = match pct {
            Some(p) => (p - last_reported_pct) >= 2.0 || downloaded == total.unwrap_or(0),
            None => downloaded.saturating_sub(last_reported_bytes) >= 512 * 1024,
        };

        if should_emit {
            if let Some(p) = pct {
                last_reported_pct = p;
            }
            last_reported_bytes = downloaded;
            emit_engine_status(
                app,
                manager,
                engine,
                "downloading",
                format!("Downloading {label}..."),
                pct,
                Some(downloaded),
                total,
            );
        }
    }

    Ok(data)
}

async fn extract_ffmpeg_from_zip(zip_bytes: Vec<u8>) -> Result<(Vec<u8>, Vec<u8>), String> {
    tokio::task::spawn_blocking(move || -> Result<(Vec<u8>, Vec<u8>), String> {
        let cursor = std::io::Cursor::new(zip_bytes);
        let mut archive =
            zip::ZipArchive::new(cursor).map_err(|e| format!("Invalid FFmpeg zip: {e}"))?;
        let mut ffmpeg_data: Option<Vec<u8>> = None;
        let mut ffprobe_data: Option<Vec<u8>> = None;

        for i in 0..archive.len() {
            let mut file = archive
                .by_index(i)
                .map_err(|e| format!("Zip entry error: {e}"))?;
            let name = file.name().to_string();
            if name.ends_with("/ffmpeg.exe") || name.eq_ignore_ascii_case("ffmpeg.exe") {
                let mut buf = Vec::new();
                std::io::Read::read_to_end(&mut file, &mut buf)
                    .map_err(|e| format!("Read ffmpeg.exe failed: {e}"))?;
                ffmpeg_data = Some(buf);
            } else if name.ends_with("/ffprobe.exe") || name.eq_ignore_ascii_case("ffprobe.exe") {
                let mut buf = Vec::new();
                std::io::Read::read_to_end(&mut file, &mut buf)
                    .map_err(|e| format!("Read ffprobe.exe failed: {e}"))?;
                ffprobe_data = Some(buf);
            }
            if ffmpeg_data.is_some() && ffprobe_data.is_some() {
                break;
            }
        }

        match (ffmpeg_data, ffprobe_data) {
            (Some(ff), Some(fp)) => Ok((ff, fp)),
            _ => Err("ffmpeg.exe or ffprobe.exe missing from zip".to_string()),
        }
    })
    .await
    .map_err(|e| format!("FFmpeg extract task failed: {e}"))?
}

/// Downloads the official Windows x64 `yt-dlp.exe` release binary into `%LocalAppData%\Grabbit\bin\`.
pub async fn download_yt_dlp(
    app: &AppHandle,
    manager: Option<&EngineManager>,
) -> Result<String, String> {
    let client = build_http_client()?;
    let bytes = download_bytes_with_progress(
        &client,
        YT_DLP_RELEASE_URL,
        app,
        manager,
        "yt-dlp",
        "yt-dlp.exe",
    )
    .await?;

    let bin_dir = writable_bin_dir(app);
    let yt_path = bin_dir.join("yt-dlp.exe");
    atomic_swap_binary(&yt_path, &bytes)?;

    let installed_ver = query_yt_dlp_version(&yt_path).await.unwrap_or_default();
    let mut versions = read_versions(app);
    versions.yt_dlp = installed_ver.clone();
    versions.last_checked = now_unix_secs();
    let _ = write_versions(app, &versions);

    emit_engine_status(
        app,
        manager,
        "yt-dlp",
        "ready",
        "yt-dlp.exe ready",
        Some(100.0),
        None,
        None,
    );
    Ok(installed_ver)
}

/// Downloads `ffmpeg.exe` and `ffprobe.exe` from the official gyan.dev
/// `ffmpeg-release-essentials.zip` archive into `%LocalAppData%\Grabbit\bin\`.
pub async fn download_ffmpeg_essentials(
    app: &AppHandle,
    manager: Option<&EngineManager>,
) -> Result<String, String> {
    let client = build_http_client()?;
    let zip_bytes = download_bytes_with_progress(
        &client,
        FFMPEG_ESSENTIALS_URL,
        app,
        manager,
        "ffmpeg",
        "FFmpeg essentials",
    )
    .await?;

    emit_engine_status(
        app,
        manager,
        "ffmpeg",
        "extracting",
        "Extracting ffmpeg.exe and ffprobe.exe...",
        None,
        None,
        None,
    );

    let (ffmpeg_bytes, ffprobe_bytes) = extract_ffmpeg_from_zip(zip_bytes).await?;

    let bin_dir = writable_bin_dir(app);
    atomic_swap_binary(&bin_dir.join("ffmpeg.exe"), &ffmpeg_bytes)?;
    atomic_swap_binary(&bin_dir.join("ffprobe.exe"), &ffprobe_bytes)?;

    let new_ver = query_ffmpeg_version(&bin_dir.join("ffmpeg.exe"))
        .await
        .unwrap_or_default();

    let mut versions = read_versions(app);
    versions.ffmpeg_version = new_ver.clone();
    versions.last_checked = now_unix_secs();
    let _ = write_versions(app, &versions);

    emit_engine_status(
        app,
        manager,
        "ffmpeg",
        "ready",
        "FFmpeg ready",
        Some(100.0),
        None,
        None,
    );
    Ok(new_ver)
}

/// Updates `yt-dlp.exe` in `%LocalAppData%\Grabbit\bin\` via `yt-dlp.exe -U`
/// (or downloads it directly if missing).
pub async fn update_yt_dlp(app: &AppHandle) -> Result<(bool, String), String> {
    let bin_dir = writable_bin_dir(app);
    let yt_path = bin_dir.join("yt-dlp.exe");
    if !is_valid_binary_file(&yt_path) {
        let ver = download_yt_dlp(app, None).await?;
        return Ok((true, ver));
    }

    let before = query_yt_dlp_version(&yt_path).await.unwrap_or_default();

    let mut cmd = Command::new(&yt_path);
    cmd.arg("-U").current_dir(&bin_dir);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Failed to run yt-dlp -U: {e}"))?;

    let after = query_yt_dlp_version(&yt_path)
        .await
        .unwrap_or_else(|| before.clone());

    let mut versions = read_versions(app);
    versions.yt_dlp = after.clone();
    versions.last_checked = now_unix_secs();
    let _ = write_versions(app, &versions);

    let stdout = String::from_utf8_lossy(&output.stdout);
    let updated = !after.is_empty() && after != before || stdout.contains("Updated yt-dlp");
    Ok((updated, after))
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    assets: Vec<GithubAsset>,
}

/// Checks `BtbN/FFmpeg-Builds` latest release; downloads `win64-gpl.zip` if `tag_name` changed
/// or if `ffmpeg.exe`/`ffprobe.exe` is missing, extracts both binaries, swaps atomically via `.old`,
/// and updates `versions.json`.
pub async fn update_ffmpeg(app: &AppHandle) -> Result<(bool, String), String> {
    update_ffmpeg_with_progress(app, None).await
}

async fn update_ffmpeg_with_progress(
    app: &AppHandle,
    manager: Option<&EngineManager>,
) -> Result<(bool, String), String> {
    let client = build_http_client()?;
    let release: GithubRelease = client
        .get("https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest")
        .header("User-Agent", USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("FFmpeg update check failed: {e}"))?
        .error_for_status()
        .map_err(|e| format!("FFmpeg API status error: {e}"))?
        .json()
        .await
        .map_err(|e| format!("FFmpeg API JSON error: {e}"))?;

    let bin_dir = writable_bin_dir(app);
    let binaries_present = is_valid_binary_file(&bin_dir.join("ffmpeg.exe"))
        && is_valid_binary_file(&bin_dir.join("ffprobe.exe"));

    let mut versions = read_versions(app);
    if binaries_present && !versions.ffmpeg_tag.is_empty() && versions.ffmpeg_tag == release.tag_name
    {
        versions.last_checked = now_unix_secs();
        let _ = write_versions(app, &versions);
        let ver = if versions.ffmpeg_version.is_empty() {
            release.tag_name
        } else {
            versions.ffmpeg_version
        };
        return Ok((false, ver));
    }

    let asset = release
        .assets
        .iter()
        .find(|a| {
            a.name.ends_with("win64-gpl.zip")
                && !a.name.contains("shared")
                && a.name.contains("master-latest")
        })
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.ends_with("win64-gpl.zip") && !a.name.contains("shared"))
        })
        .ok_or_else(|| "No win64-gpl.zip asset found in BtbN/FFmpeg-Builds".to_string())?;

    let zip_bytes = download_bytes_with_progress(
        &client,
        &asset.browser_download_url,
        app,
        manager,
        "ffmpeg",
        "FFmpeg",
    )
    .await?;

    emit_engine_status(
        app,
        manager,
        "ffmpeg",
        "extracting",
        "Extracting ffmpeg.exe and ffprobe.exe...",
        None,
        None,
        None,
    );

    let extracted = extract_ffmpeg_from_zip(zip_bytes).await?;

    atomic_swap_binary(&bin_dir.join("ffmpeg.exe"), &extracted.0)?;
    atomic_swap_binary(&bin_dir.join("ffprobe.exe"), &extracted.1)?;

    let new_ver = query_ffmpeg_version(&bin_dir.join("ffmpeg.exe"))
        .await
        .unwrap_or_else(|| release.tag_name.clone());

    versions.ffmpeg_tag = release.tag_name;
    versions.ffmpeg_version = new_ver.clone();
    versions.last_checked = now_unix_secs();
    let _ = write_versions(app, &versions);

    emit_engine_status(
        app,
        manager,
        "ffmpeg",
        "ready",
        "FFmpeg ready",
        Some(100.0),
        None,
        None,
    );

    Ok((true, new_ver))
}

/// Checks `https://imagemagick.org/archive/binaries/` for the latest
/// `ImageMagick-7.*-portable-Q16-HDRI-x64.zip` (falling back to GitHub Releases
/// `ImageMagick/ImageMagick` portable `.zip`/`.7z` if the archive listing is unavailable),
/// downloads & extracts `magick.exe` if the version changed or the binary is missing,
/// swaps atomically via `.old`, and updates `versions.json`.
pub async fn update_imagemagick(app: &AppHandle) -> Result<(bool, String), String> {
    update_imagemagick_with_progress(app, None).await
}

async fn update_imagemagick_with_progress(
    app: &AppHandle,
    manager: Option<&EngineManager>,
) -> Result<(bool, String), String> {
    let client = build_http_client()?;

    let mut latest_ver: Option<String> = None;
    let mut download_url: Option<String> = None;
    let mut is_7z = false;

    if let Ok(resp) = client
        .get("https://imagemagick.org/archive/binaries/")
        .header("User-Agent", USER_AGENT)
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(html) = resp.text().await {
                if let Ok(re) = Regex::new(r"ImageMagick-(7\.[0-9.\-]+)-portable-Q16-HDRI-x64\.zip")
                {
                    let mut candidates: Vec<(String, String)> = re
                        .captures_iter(&html)
                        .map(|cap| (cap[1].to_string(), cap[0].to_string()))
                        .collect();
                    candidates.sort_by(|a, b| a.0.cmp(&b.0));
                    candidates.dedup();
                    if let Some((ver, filename)) = candidates.last().cloned() {
                        latest_ver = Some(ver);
                        download_url =
                            Some(format!("https://imagemagick.org/archive/binaries/{filename}"));
                    }
                }
            }
        }
    }

    if download_url.is_none() {
        let release: GithubRelease = client
            .get("https://api.github.com/repos/ImageMagick/ImageMagick/releases/latest")
            .header("User-Agent", USER_AGENT)
            .send()
            .await
            .map_err(|e| format!("ImageMagick GitHub check failed: {e}"))?
            .error_for_status()
            .map_err(|e| format!("ImageMagick GitHub status error: {e}"))?
            .json()
            .await
            .map_err(|e| format!("ImageMagick GitHub JSON error: {e}"))?;

        if let Some(asset) = release
            .assets
            .iter()
            .find(|a| a.name.ends_with("portable-Q16-HDRI-x64.zip"))
            .or_else(|| {
                release
                    .assets
                    .iter()
                    .find(|a| a.name.ends_with("portable-Q16-HDRI-x64.7z"))
            })
        {
            is_7z = asset.name.ends_with(".7z");
            latest_ver = Some(release.tag_name);
            download_url = Some(asset.browser_download_url.clone());
        }
    }

    let latest_ver = latest_ver
        .ok_or_else(|| "No ImageMagick portable x64 build found".to_string())?;
    let download_url = download_url
        .ok_or_else(|| "No ImageMagick portable x64 download URL found".to_string())?;

    let bin_dir = writable_bin_dir(app);
    let magick_present = is_valid_binary_file(&bin_dir.join("magick.exe"));

    let mut versions = read_versions(app);
    if magick_present && !versions.imagemagick.is_empty() && versions.imagemagick == latest_ver {
        versions.last_checked = now_unix_secs();
        let _ = write_versions(app, &versions);
        return Ok((false, latest_ver));
    }

    let archive_bytes = download_bytes_with_progress(
        &client,
        &download_url,
        app,
        manager,
        "magick",
        "ImageMagick",
    )
    .await?;

    emit_engine_status(
        app,
        manager,
        "magick",
        "extracting",
        "Extracting magick.exe...",
        None,
        None,
        None,
    );

    let magick_bytes = if !is_7z {
        tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
            let cursor = std::io::Cursor::new(archive_bytes);
            let mut archive = zip::ZipArchive::new(cursor)
                .map_err(|e| format!("Invalid ImageMagick zip: {e}"))?;
            for i in 0..archive.len() {
                let mut file = archive
                    .by_index(i)
                    .map_err(|e| format!("Zip entry error: {e}"))?;
                let name = file.name().to_string();
                if name.ends_with("/magick.exe") || name.eq_ignore_ascii_case("magick.exe") {
                    let mut buf = Vec::new();
                    std::io::Read::read_to_end(&mut file, &mut buf)
                        .map_err(|e| format!("Read magick.exe failed: {e}"))?;
                    return Ok(buf);
                }
            }
            Err("magick.exe not found in ImageMagick archive".to_string())
        })
        .await
        .map_err(|e| format!("ImageMagick extract task failed: {e}"))??
    } else {
        let tmp_dir = std::env::temp_dir().join(format!("grabbit_im_{}", now_unix_secs()));
        let archive_path = tmp_dir.join("im.7z");
        let extract_dir = tmp_dir.join("out");
        std::fs::create_dir_all(&extract_dir)
            .map_err(|e| format!("Failed to create temp extract dir: {e}"))?;
        std::fs::write(&archive_path, &archive_bytes)
            .map_err(|e| format!("Failed to write temp 7z: {e}"))?;

        let mut tar_cmd = Command::new("tar");
        tar_cmd.args([
            "-xf",
            &archive_path.to_string_lossy(),
            "-C",
            &extract_dir.to_string_lossy(),
        ]);
        #[cfg(windows)]
        tar_cmd.creation_flags(CREATE_NO_WINDOW);
        let tar_out = tar_cmd
            .output()
            .await
            .map_err(|e| format!("Failed to run tar for ImageMagick 7z: {e}"))?;
        if !tar_out.status.success() {
            let _ = std::fs::remove_dir_all(&tmp_dir);
            return Err(format!(
                "tar extraction failed: {}",
                String::from_utf8_lossy(&tar_out.stderr)
            ));
        }

        fn find_magick_recursive(dir: &Path) -> Option<PathBuf> {
            let entries = std::fs::read_dir(dir).ok()?;
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file()
                    && p.file_name()
                        .and_then(|s| s.to_str())
                        .map(|s| s.eq_ignore_ascii_case("magick.exe"))
                        .unwrap_or(false)
                {
                    return Some(p);
                } else if p.is_dir() {
                    if let Some(found) = find_magick_recursive(&p) {
                        return Some(found);
                    }
                }
            }
            None
        }

        let found = find_magick_recursive(&extract_dir);
        let bytes = match found {
            Some(p) => std::fs::read(&p).map_err(|e| format!("Failed to read magick.exe: {e}")),
            None => Err("magick.exe not found in extracted 7z".to_string()),
        };
        let _ = std::fs::remove_dir_all(&tmp_dir);
        bytes?
    };

    atomic_swap_binary(&bin_dir.join("magick.exe"), &magick_bytes)?;

    let installed_ver = query_magick_version(&bin_dir.join("magick.exe"))
        .await
        .unwrap_or_else(|| latest_ver.clone());

    versions.imagemagick = installed_ver.clone();
    versions.last_checked = now_unix_secs();
    let _ = write_versions(app, &versions);

    emit_engine_status(
        app,
        manager,
        "magick",
        "ready",
        "ImageMagick ready",
        Some(100.0),
        None,
        None,
    );

    Ok((true, installed_ver))
}

/// Runs the silent background auto-updater if >12 hours since `last_checked`
/// and no queue job is currently active.
pub async fn run_silent_auto_update_if_due<F>(
    app: AppHandle,
    manager: EngineManager,
    has_active_jobs: F,
) where
    F: Fn() -> bool,
{
    let versions = read_versions(&app);
    let now = now_unix_secs();
    if versions.last_checked > 0 && now.saturating_sub(versions.last_checked) < TWELVE_HOURS_SECS {
        return;
    }

    if has_active_jobs() {
        return;
    }

    let _guard = manager.update_lock.lock().await;

    if !has_active_jobs() {
        let _ = update_yt_dlp(&app).await;
    }
    if !has_active_jobs() {
        let _ = update_ffmpeg(&app).await;
    }
    if !has_active_jobs() {
        let _ = update_imagemagick(&app).await;
    }
}
