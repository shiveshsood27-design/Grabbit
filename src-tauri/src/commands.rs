use crate::engines::{
    self, read_versions, resolve_binary, writable_bin_dir, EngineManager, CREATE_NO_WINDOW,
};
use base64::Engine as _;
use serde::Serialize;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{Mutex, OnceCell};

#[derive(Clone, Copy, Debug)]
struct YtDlpCapabilities {
    js_runtimes: bool,
    remote_components: bool,
}

static YT_DLP_CAPS: OnceCell<YtDlpCapabilities> = OnceCell::const_new();
static NODE_RUNTIME_ARG: OnceCell<String> = OnceCell::const_new();

async fn get_yt_dlp_capabilities(bin: &Path) -> YtDlpCapabilities {
    *YT_DLP_CAPS
        .get_or_init(|| async {
            let mut cmd = Command::new(bin);
            cmd.arg("--help");
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            if let Ok(out) = cmd.output().await {
                let text = String::from_utf8_lossy(&out.stdout);
                return YtDlpCapabilities {
                    js_runtimes: text.contains("--js-runtimes"),
                    remote_components: text.contains("--remote-components"),
                };
            }
            YtDlpCapabilities {
                js_runtimes: false,
                remote_components: false,
            }
        })
        .await
}

async fn get_node_runtime_arg() -> &'static str {
    NODE_RUNTIME_ARG
        .get_or_init(|| async {
            if let Ok(path) = which::which("node") {
                return format!("node:{}", path.display());
            }
            #[cfg(windows)]
            {
                let pf = PathBuf::from(r"C:\Program Files\nodejs\node.exe");
                if pf.is_file() {
                    return format!("node:{}", pf.display());
                }
                if let Some(local) = std::env::var_os("LOCALAPPDATA") {
                    let user_node = PathBuf::from(local)
                        .join("Programs")
                        .join("nodejs")
                        .join("node.exe");
                    if user_node.is_file() {
                        return format!("node:{}", user_node.display());
                    }
                }
            }
            "node".to_string()
        })
        .await
        .as_str()
}

fn is_cookie_lock_error(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    lower.contains("dpapi")
        || lower.contains("could not copy chrome cookie")
        || lower.contains("failed to decrypt")
        || lower.contains("cookie database")
        || lower.contains("cookies-from-browser")
        || (lower.contains("cookie")
            && (lower.contains("permission")
                || lower.contains("locked")
                || lower.contains("error")))
}

fn is_filename_errno22_error(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    lower.contains("errno 22")
        || lower.contains("invalid argument")
        || lower.contains("cannot open output file")
        || lower.contains("oserror")
        || lower.contains("file name too long")
}

fn is_403_or_sabr_error(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    lower.contains("http error 403")
        || lower.contains("403: forbidden")
        || lower.contains("sign in to confirm")
        || lower.contains("sabr")
        || lower.contains("requested format is not available")
}

fn is_mp4_merge_error(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    (lower.contains("merger")
        || lower.contains("ffmpeg")
        || lower.contains("postprocessing")
        || lower.contains("could not write header")
        || lower.contains("muxing"))
        && (lower.contains("mp4")
            || lower.contains("opus")
            || lower.contains("vp9")
            || lower.contains("av1")
            || lower.contains("codec not currently supported"))
}

fn is_youtube_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.contains("youtube.com") || lower.contains("youtu.be")
}

#[derive(Default)]
pub struct ProcessRegistry {
    pub children: Arc<Mutex<HashMap<String, u32>>>,
    pub job_dirs: Arc<Mutex<HashMap<String, String>>>,
    pub cancelled_ids: Arc<Mutex<HashSet<String>>>,
    pub active_count: Arc<AtomicUsize>,
}

impl ProcessRegistry {
    pub fn has_active_jobs(&self) -> bool {
        self.active_count.load(Ordering::SeqCst) > 0
    }
}

#[derive(Clone, Serialize)]
pub struct JobProgressEvent {
    pub id: String,
    pub line: String,
    pub kind: String,
    pub percent: Option<f64>,
    pub speed: Option<String>,
    #[serde(rename = "etaSeconds")]
    pub eta_seconds: Option<u64>,
    #[serde(rename = "stageLabel")]
    pub stage_label: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct JobCompleteEvent {
    pub id: String,
    pub success: bool,
    pub output_path: String,
    pub error: Option<String>,
    #[serde(rename = "durationSeconds")]
    pub duration_seconds: Option<u64>,
}

#[derive(Serialize)]
pub struct EngineVersionsSummary {
    #[serde(rename = "yt-dlp")]
    pub yt_dlp: String,
    pub ffmpeg: String,
    pub magick: String,
}

#[derive(Serialize)]
pub struct BinaryStatus {
    #[serde(rename = "yt-dlp")]
    pub yt_dlp: bool,
    pub ffmpeg: bool,
    pub ffprobe: bool,
    pub magick: bool,
    pub initialized: bool,
    pub versions: EngineVersionsSummary,
}

#[derive(Serialize)]
pub struct HardwareCapabilities {
    pub nvenc: bool,
    pub qsv: bool,
    pub amf: bool,
    pub cpu: bool,
}

#[derive(Serialize)]
pub struct AnalyzeMediaResult {
    pub title: String,
    pub uploader: String,
    #[serde(rename = "durationSeconds")]
    pub duration_seconds: u64,
    #[serde(rename = "durationFormatted")]
    pub duration_formatted: String,
    #[serde(rename = "thumbnailDataUrl")]
    pub thumbnail_data_url: Option<String>,
    pub formats: Vec<String>,
    #[serde(rename = "formatSizes")]
    pub format_sizes: HashMap<String, u64>,
    #[serde(rename = "extractorKey")]
    pub extractor_key: Option<String>,
    #[serde(rename = "isEstimatedDuration")]
    pub is_estimated_duration: bool,
}

#[derive(Serialize)]
pub struct EngineUpdateResult {
    #[serde(rename = "hasUpdate")]
    pub has_update: bool,
    #[serde(rename = "latestVersion")]
    pub latest_version: String,
    #[serde(rename = "currentVersion")]
    pub current_version: String,
    pub versions: EngineVersionsSummary,
}

#[derive(Clone, Serialize)]
pub struct MuxAudioTrackResult {
    pub index: usize,
    pub label: String,
    pub language: String,
    pub codec: String,
    pub channels: String,
}

#[derive(Serialize)]
pub struct LocalVideoInspectResult {
    pub name: String,
    pub path: String,
    #[serde(rename = "sizeBytes")]
    pub size_bytes: u64,
    #[serde(rename = "durationSeconds")]
    pub duration_seconds: u64,
    #[serde(rename = "durationFormatted")]
    pub duration_formatted: String,
    pub codec: String,
    pub fps: u32,
    pub width: u32,
    pub height: u32,
    #[serde(rename = "thumbnailUrl")]
    pub thumbnail_url: String,
    #[serde(rename = "audioTracks")]
    pub audio_tracks: Vec<MuxAudioTrackResult>,
    #[serde(rename = "isAudioOnly")]
    pub is_audio_only: bool,
}

#[derive(Serialize)]
pub struct LocalImageInspectResult {
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(rename = "sizeBytes")]
    pub size_bytes: u64,
    pub format: String,
    pub width: u32,
    pub height: u32,
    #[serde(rename = "previewUrl")]
    pub preview_url: String,
}

fn normalize_output_path(raw: &str) -> String {
    if cfg!(windows) {
        raw.replace('/', "\\")
    } else {
        raw.to_string()
    }
}

fn ensure_parent_dir(path_str: &str) {
    if let Some(parent) = Path::new(path_str).parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
}

fn format_hms(seconds: u64) -> String {
    let hrs = seconds / 3600;
    let mins = (seconds % 3600) / 60;
    let secs = seconds % 60;
    if hrs > 0 {
        format!("{hrs:02}:{mins:02}:{secs:02}")
    } else {
        format!("{mins:02}:{secs:02}")
    }
}

fn select_video_encoder(codec: &str, hw: &str) -> (&'static str, bool) {
    match (codec, hw) {
        ("h264", "nvenc") => ("h264_nvenc", false),
        ("h264", "qsv") => ("h264_qsv", false),
        ("h264", "amf") => ("h264_amf", false),
        ("h264", _) => ("libx264", true),
        ("hevc", "nvenc") => ("hevc_nvenc", false),
        ("hevc", "qsv") => ("hevc_qsv", false),
        ("hevc", "amf") => ("hevc_amf", false),
        ("hevc", _) => ("libx265", true),
        ("av1", "nvenc") => ("av1_nvenc", false),
        ("av1", "qsv") => ("av1_qsv", false),
        ("av1", "amf") => ("av1_amf", false),
        ("av1", _) => ("libaom-av1", true),
        ("vp9", _) => ("libvpx-vp9", true),
        ("vp8", _) => ("libvpx", true),
        ("prores", _) => ("prores_ks", true),
        ("mpeg4", _) => ("mpeg4", true),
        _ => ("libx264", true),
    }
}

fn parse_hms_to_secs(raw: &str) -> Option<u64> {
    let parts: Vec<&str> = raw.trim().split(':').collect();
    match parts.len() {
        1 => parts[0]
            .parse::<f64>()
            .ok()
            .filter(|v| *v > 0.0)
            .map(|v| v.round() as u64),
        2 => {
            let m = parts[0].parse::<u64>().ok()?;
            let s = parts[1].parse::<f64>().ok()?.round() as u64;
            Some(m * 60 + s)
        }
        3 => {
            let h = parts[0].parse::<u64>().ok()?;
            let m = parts[1].parse::<u64>().ok()?;
            let s = parts[2].parse::<f64>().ok()?.round() as u64;
            Some(h * 3600 + m * 60 + s)
        }
        _ => None,
    }
}

fn parse_yt_dlp_progress(line: &str) -> (Option<f64>, Option<String>, Option<u64>) {
    let mut percent = None;
    let mut speed = None;
    let mut eta = None;

    if let Some(pct_idx) = line.find('%') {
        let slice = &line[..pct_idx];
        if let Some(token) = slice.split_whitespace().last() {
            if let Ok(val) = token.parse::<f64>() {
                percent = Some(val.clamp(0.0, 100.0));
            }
        }
    }

    if let Some(at_idx) = line.find(" at ") {
        let rest = line[at_idx + 4..].trim();
        if let Some(spd) = rest.split_whitespace().next() {
            speed = Some(spd.to_string());
        }
    }

    if let Some(eta_idx) = line.find(" ETA ") {
        let rest = line[eta_idx + 5..].trim();
        if let Some(token) = rest.split_whitespace().next() {
            eta = parse_hms_to_secs(token);
        }
    }

    (percent, speed, eta)
}

fn extract_yt_dlp_dest_path(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if let Some(rest) = trimmed.strip_prefix("[Merger] Merging formats into \"") {
        return rest.strip_suffix('"').map(|s| s.to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("[ExtractAudio] Destination: ") {
        return Some(rest.trim().to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("[download] Destination: ") {
        return Some(rest.trim().to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("[download] ") {
        if let Some(path) = rest.strip_suffix(" has already been downloaded") {
            return Some(path.trim().to_string());
        }
    }
    None
}

async fn spawn_and_stream(
    app: AppHandle,
    children: Arc<Mutex<HashMap<String, u32>>>,
    active_count: Arc<AtomicUsize>,
    id: String,
    mut cmd: Command,
    output_path: String,
    ffmpeg_total_duration_secs: Option<f64>,
) -> Result<(), String> {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child: Child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn binary: {e}"))?;

    active_count.fetch_add(1, Ordering::SeqCst);
    if let Some(pid) = child.id() {
        children.lock().await.insert(id.clone(), pid);
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let app_out = app.clone();
    let id_out = id.clone();
    let stdout_task = tokio::spawn(async move {
        let mut detected_dest: Option<String> = None;
        if let Some(out) = stdout {
            let mut lines = BufReader::new(out).lines();
            let mut ff_speed: Option<String> = None;
            let mut ff_out_secs: Option<f64> = None;

            while let Ok(Some(line)) = lines.next_line().await {
                if let Some(dest) = extract_yt_dlp_dest_path(&line) {
                    detected_dest = Some(dest);
                }

                if let Some(total_dur) = ffmpeg_total_duration_secs {
                    if let Some((key, val)) = line.split_once('=') {
                        match key.trim() {
                            "out_time_us" | "out_time_ms" => {
                                if let Ok(us) = val.trim().parse::<f64>() {
                                    ff_out_secs = Some(us / 1_000_000.0);
                                }
                            }
                            "speed" => {
                                let spd = val.trim();
                                if !spd.is_empty() && spd != "N/A" {
                                    ff_speed = Some(spd.to_string());
                                }
                            }
                            "progress" => {
                                let pct = if val.trim() == "end" {
                                    Some(100.0)
                                } else if total_dur > 0.0 {
                                    ff_out_secs.map(|s| ((s / total_dur) * 100.0).clamp(0.0, 99.5))
                                } else {
                                    None
                                };
                                let eta = if let (Some(cur), Some(ref spd_str)) =
                                    (ff_out_secs, &ff_speed)
                                {
                                    let mult = spd_str
                                        .trim_end_matches('x')
                                        .parse::<f64>()
                                        .unwrap_or(0.0);
                                    if mult > 0.0 && total_dur > cur {
                                        Some(((total_dur - cur) / mult).round() as u64)
                                    } else {
                                        None
                                    }
                                } else {
                                    None
                                };
                                let _ = app_out.emit(
                                    "job-progress",
                                    JobProgressEvent {
                                        id: id_out.clone(),
                                        line: format!(
                                            "ffmpeg progress: {:.1}% ({})",
                                            pct.unwrap_or(0.0),
                                            ff_speed.as_deref().unwrap_or("1.0x")
                                        ),
                                        kind: "stdout".to_string(),
                                        percent: pct,
                                        speed: ff_speed.clone(),
                                        eta_seconds: eta,
                                        stage_label: None,
                                    },
                                );
                            }
                            _ => {}
                        }
                        continue;
                    }
                }

                let (percent, speed, eta_seconds) = parse_yt_dlp_progress(&line);
                let _ = app_out.emit(
                    "job-progress",
                    JobProgressEvent {
                        id: id_out.clone(),
                        line,
                        kind: "stdout".to_string(),
                        percent,
                        speed,
                        eta_seconds,
                        stage_label: None,
                    },
                );
            }
        }
        detected_dest
    });

    let app_err = app.clone();
    let id_err = id.clone();
    let stderr_task = tokio::spawn(async move {
        let mut last_error_line: Option<String> = None;
        if let Some(err) = stderr {
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    if trimmed.contains("ERROR:")
                        || trimmed.contains("Error")
                        || trimmed.contains("error:")
                        || last_error_line.is_none()
                    {
                        last_error_line = Some(trimmed.to_string());
                    }
                }
                let _ = app_err.emit(
                    "job-progress",
                    JobProgressEvent {
                        id: id_err.clone(),
                        line,
                        kind: "stderr".to_string(),
                        percent: None,
                        speed: None,
                        eta_seconds: None,
                        stage_label: None,
                    },
                );
            }
        }
        last_error_line
    });

    let status = child.wait().await.map_err(|e| format!("Wait error: {e}"))?;
    drop(child);

    let detected_dest = stdout_task.await.ok().flatten();
    let last_stderr = stderr_task.await.ok().flatten();

    children.lock().await.remove(&id);
    active_count.fetch_sub(1, Ordering::SeqCst);

    let final_output = detected_dest.unwrap_or(output_path);
    let success = status.success();
    let _ = app.emit(
        "job-complete",
        JobCompleteEvent {
            id,
            success,
            output_path: final_output,
            error: if success {
                None
            } else {
                Some(
                    last_stderr
                        .unwrap_or_else(|| format!("Process exited with status {}", status)),
                )
            },
            duration_seconds: None,
        },
    );

    Ok(())
}

async fn fetch_thumbnail_as_data_url(url: &str) -> Option<String> {
    let client = reqwest::Client::builder()
        .user_agent("Grabbit-App")
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .ok()?;
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or("image/jpeg").trim().to_string())
        .filter(|s| s.starts_with("image/"))
        .unwrap_or_else(|| "image/jpeg".to_string());
    let bytes = resp.bytes().await.ok()?;
    if bytes.is_empty() || bytes.len() > 8 * 1024 * 1024 {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:{content_type};base64,{encoded}"))
}

async fn probe_duration_seconds(app: &AppHandle, input_path: &str) -> Option<f64> {
    let ffprobe = resolve_binary(app, "ffprobe")?;
    let mut cmd = Command::new(ffprobe);
    cmd.args([
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        input_path,
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|d| *d > 0.0)
}

async fn extract_video_thumbnail_data_url(
    app: &AppHandle,
    input_path: &str,
    duration_secs: u64,
) -> Option<String> {
    let ffmpeg = resolve_binary(app, "ffmpeg")?;
    let seek = if duration_secs >= 2 { "00:00:01" } else { "00:00:00" };
    let mut cmd = Command::new(ffmpeg);
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        seek,
        "-i",
        input_path,
        "-frames:v",
        "1",
        "-vf",
        "scale=320:-2",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "5",
        "pipe:1",
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().await.ok()?;
    if !out.status.success() || out.stdout.is_empty() {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&out.stdout);
    Some(format!("data:image/jpeg;base64,{encoded}"))
}

async fn extract_image_preview_data_url(magick: &Path, input_path: &str) -> Option<String> {
    let mut cmd = Command::new(magick);
    cmd.args([
        input_path,
        "-auto-orient",
        "-thumbnail",
        "320x240>",
        "-quality",
        "80",
        "jpeg:-",
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().await.ok()?;
    if !out.status.success() || out.stdout.is_empty() {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&out.stdout);
    Some(format!("data:image/jpeg;base64,{encoded}"))
}

#[tauri::command]
pub async fn check_binaries(
    app: AppHandle,
    engine_mgr: State<'_, EngineManager>,
) -> Result<BinaryStatus, String> {
    let versions = if !engine_mgr.initialized.load(Ordering::SeqCst) {
        engines::init_engines(&app, &engine_mgr).await
    } else {
        read_versions(&app)
    };

    Ok(BinaryStatus {
        yt_dlp: resolve_binary(&app, "yt-dlp").is_some(),
        ffmpeg: resolve_binary(&app, "ffmpeg").is_some(),
        ffprobe: resolve_binary(&app, "ffprobe").is_some(),
        magick: resolve_binary(&app, "magick").is_some(),
        initialized: engine_mgr.initialized.load(Ordering::SeqCst),
        versions: EngineVersionsSummary {
            yt_dlp: versions.yt_dlp,
            ffmpeg: versions.ffmpeg_version,
            magick: versions.imagemagick,
        },
    })
}

#[tauri::command]
pub async fn get_hardware_capabilities(app: AppHandle) -> HardwareCapabilities {
    if let Some(bin) = resolve_binary(&app, "ffmpeg") {
        let mut cmd = Command::new(bin);
        cmd.args(["-hide_banner", "-encoders"]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        if let Ok(output) = cmd.output().await {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                return HardwareCapabilities {
                    nvenc: text.contains("_nvenc"),
                    qsv: text.contains("_qsv"),
                    amf: text.contains("_amf"),
                    cpu: true,
                };
            }
        }
    }

    HardwareCapabilities {
        nvenc: false,
        qsv: false,
        amf: false,
        cpu: true,
    }
}

fn resolve_ffmpeg_dir(app: &AppHandle) -> Option<String> {
    if let Some(ff) = resolve_binary(app, "ffmpeg") {
        if let Some(parent) = ff.parent() {
            return Some(parent.to_string_lossy().to_string());
        }
    }
    let dir = writable_bin_dir(app);
    if dir.is_dir() {
        return Some(dir.to_string_lossy().to_string());
    }
    None
}

fn normalize_dest_dir(raw: &str) -> String {
    let norm = normalize_output_path(raw);
    let trimmed = norm.trim();
    if trimmed.len() > 3 {
        trimmed.trim_end_matches(['\\', '/']).to_string()
    } else {
        trimmed.to_string()
    }
}

fn build_yt_dlp_analyze_cmd(
    bin: &Path,
    caps: YtDlpCapabilities,
    node_arg: &str,
    ff_dir: Option<&str>,
    browser_cookies: Option<&str>,
    url: &str,
) -> Command {
    let mut cmd = Command::new(bin);
    cmd.args(["--dump-single-json", "--no-warnings", "--no-playlist"]);
    if caps.js_runtimes {
        cmd.args(["--js-runtimes", node_arg]);
    }
    if caps.remote_components {
        cmd.args(["--remote-components", "ejs:github"]);
    }
    if let Some(dir) = ff_dir {
        cmd.args(["--ffmpeg-location", dir]);
    }
    if let Some(browser) = browser_cookies {
        cmd.args(["--cookies-from-browser", browser]);
    }
    cmd.arg(url);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

struct DownloadAttemptOpts<'a> {
    format: &'a str,
    container: Option<&'a str>,
    dest_dir: &'a str,
    browser_cookies: Option<&'a str>,
    restrict_filenames: bool,
    youtube_safari_fallback: bool,
    url: &'a str,
}

fn build_yt_dlp_download_cmd(
    bin: &Path,
    caps: YtDlpCapabilities,
    node_arg: &str,
    ff_dir: Option<&str>,
    opts: &DownloadAttemptOpts<'_>,
) -> Command {
    let mut cmd = Command::new(bin);
    cmd.args([
        "--newline",
        "--progress",
        "--no-playlist",
        "--windows-filenames",
        "--trim-filenames",
        "80",
        "--file-access-retries",
        "5",
        "--continue",
        "--retries",
        "15",
        "--fragment-retries",
        "15",
        "--retry-sleep",
        "fragment:exp=1:20",
        "--socket-timeout",
        "30",
        "--concurrent-fragments",
        "4",
    ]);
    if opts.restrict_filenames {
        cmd.arg("--restrict-filenames");
    }
    if caps.js_runtimes {
        cmd.args(["--js-runtimes", node_arg]);
    }
    if caps.remote_components {
        cmd.args(["--remote-components", "ejs:github"]);
    }
    if let Some(dir) = ff_dir {
        cmd.args(["--ffmpeg-location", dir]);
    }
    if opts.youtube_safari_fallback && is_youtube_url(opts.url) {
        cmd.args(["--extractor-args", "youtube:player_client=web_safari"]);
    }
    cmd.args(["-f", opts.format]);

    let container_lower = opts
        .container
        .map(|s| s.trim().to_lowercase())
        .unwrap_or_default();
    if opts.format.trim() == "bestaudio/best"
        || matches!(container_lower.as_str(), "m4a" | "mp3" | "opus")
    {
        let audio_ext = if container_lower.is_empty() {
            "m4a"
        } else {
            container_lower.as_str()
        };
        cmd.args(["-x", "--audio-format", audio_ext]);
    } else if !container_lower.is_empty() {
        cmd.args(["--merge-output-format", &container_lower]);
    }

    cmd.args(["-P", opts.dest_dir, "-o", "%(title).80B [%(id)s].%(ext)s"]);

    if let Some(browser) = opts.browser_cookies {
        cmd.args(["--cookies-from-browser", browser]);
    }

    cmd.arg(opts.url);
    cmd
}

fn parse_last_json_line(stdout: &[u8]) -> Option<serde_json::Value> {
    let text = String::from_utf8_lossy(stdout);
    for line in text.lines().rev() {
        let trimmed = line.trim();
        if trimmed.starts_with('{') && trimmed.ends_with('}') {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                return Some(val);
            }
        }
    }
    serde_json::from_slice::<serde_json::Value>(stdout).ok()
}

fn extract_duration_from_json_obj(obj: &serde_json::Value) -> Option<f64> {
    if let Some(d) = obj.get("duration").and_then(|v| v.as_f64()) {
        if d > 0.0 && d.is_finite() {
            return Some(d);
        }
    }
    if let Some(s) = obj.get("duration_string").and_then(|v| v.as_str()) {
        if let Some(secs) = parse_hms_to_secs(s) {
            if secs > 0 {
                return Some(secs as f64);
            }
        }
    }
    None
}

fn extract_multi_source_duration(val: &serde_json::Value) -> Option<f64> {
    // 1 & 2. Top-level duration or duration_string
    if let Some(d) = extract_duration_from_json_obj(val) {
        return Some(d);
    }

    // 3. First entry in entries[0] (Instagram carousels/reels, multi-clip posts)
    if let Some(first_entry) = val
        .get("entries")
        .and_then(|e| e.as_array())
        .and_then(|arr| arr.first())
    {
        if let Some(d) = extract_duration_from_json_obj(first_entry) {
            return Some(d);
        }
    }

    // 4. Maximum duration across requested_formats or formats
    let mut max_fmt_dur: f64 = 0.0;
    for key in ["requested_formats", "formats"] {
        if let Some(arr) = val.get(key).and_then(|v| v.as_array()) {
            for fmt in arr {
                if let Some(d) = fmt.get("duration").and_then(|v| v.as_f64()) {
                    if d > max_fmt_dur && d.is_finite() {
                        max_fmt_dur = d;
                    }
                }
            }
        }
    }
    if max_fmt_dur > 0.0 {
        return Some(max_fmt_dur);
    }

    // 5. Estimate from filesize/filesize_approx and tbr bitrate
    let try_bitrate_est = |obj: &serde_json::Value| -> Option<f64> {
        let bytes = obj
            .get("filesize")
            .and_then(|v| v.as_f64())
            .or_else(|| obj.get("filesize_approx").and_then(|v| v.as_f64()))?;
        let tbr = obj.get("tbr").and_then(|v| v.as_f64())?;
        if bytes > 0.0 && tbr > 0.0 {
            let est = (bytes * 8.0) / (tbr * 1000.0);
            if est > 0.5 && est.is_finite() {
                return Some(est);
            }
        }
        None
    };

    if let Some(est) = try_bitrate_est(val) {
        return Some(est);
    }
    for key in ["requested_formats", "formats"] {
        if let Some(arr) = val.get(key).and_then(|v| v.as_array()) {
            for fmt in arr {
                if let Some(est) = try_bitrate_est(fmt) {
                    return Some(est);
                }
            }
        }
    }

    None
}

fn extract_direct_stream_for_probe(val: &serde_json::Value) -> Option<(String, Option<String>)> {
    let build_headers = |obj: &serde_json::Value| -> Option<String> {
        let map = obj
            .get("http_headers")
            .or_else(|| val.get("http_headers"))
            .and_then(|v| v.as_object())?;
        let mut out = String::new();
        for key in ["User-Agent", "Referer", "Cookie"] {
            if let Some(v) = map.get(key).and_then(|x| x.as_str()) {
                if !v.trim().is_empty() {
                    out.push_str(key);
                    out.push_str(": ");
                    out.push_str(v.trim());
                    out.push_str("\r\n");
                }
            }
        }
        if out.is_empty() {
            None
        } else {
            Some(out)
        }
    };

    if let Some(u) = val.get("url").and_then(|v| v.as_str()) {
        if u.starts_with("http://") || u.starts_with("https://") {
            return Some((u.to_string(), build_headers(val)));
        }
    }
    if let Some(rf) = val
        .get("requested_formats")
        .and_then(|v| v.as_array())
        .and_then(|a| a.first())
    {
        if let Some(u) = rf.get("url").and_then(|v| v.as_str()) {
            if u.starts_with("http://") || u.starts_with("https://") {
                return Some((u.to_string(), build_headers(rf)));
            }
        }
    }
    if let Some(arr) = val.get("formats").and_then(|v| v.as_array()) {
        // Prefer MP4/video format URL
        if let Some(best) = arr.iter().rev().find(|f| {
            let ext = f.get("ext").and_then(|v| v.as_str()).unwrap_or("");
            let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("");
            let url_ok = f
                .get("url")
                .and_then(|v| v.as_str())
                .map(|s| s.starts_with("http://") || s.starts_with("https://"))
                .unwrap_or(false);
            url_ok && (ext.eq_ignore_ascii_case("mp4") || vcodec != "none")
        }) {
            if let Some(u) = best.get("url").and_then(|v| v.as_str()) {
                return Some((u.to_string(), build_headers(best)));
            }
        }
    }
    None
}

async fn probe_remote_stream_duration(
    app: &AppHandle,
    stream_url: &str,
    headers: Option<&str>,
) -> Option<f64> {
    let ffprobe = resolve_binary(app, "ffprobe")?;
    let mut cmd = Command::new(ffprobe);
    cmd.args(["-v", "error"]);
    if let Some(h) = headers {
        if !h.is_empty() {
            cmd.args(["-headers", h]);
        }
    }
    cmd.args([
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        stream_url,
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = tokio::time::timeout(std::time::Duration::from_secs(4), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|d| *d > 0.0 && d.is_finite())
}

#[tauri::command]
pub async fn analyze_media(
    app: AppHandle,
    url: String,
    browser_cookies: String,
) -> Result<AnalyzeMediaResult, String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("Invalid media URL: must start with http:// or https://".to_string());
    }

    let bin = resolve_binary(&app, "yt-dlp")
        .ok_or_else(|| "yt-dlp.exe not found in app bin directory or PATH".to_string())?;
    let caps = get_yt_dlp_capabilities(&bin).await;
    let node_arg = get_node_runtime_arg().await;
    let ff_dir = resolve_ffmpeg_dir(&app);

    let cookie_opt = if !browser_cookies.eq_ignore_ascii_case("none")
        && !browser_cookies.trim().is_empty()
    {
        Some(browser_cookies.trim())
    } else {
        None
    };

    let mut output = build_yt_dlp_analyze_cmd(
        &bin,
        caps,
        node_arg,
        ff_dir.as_deref(),
        cookie_opt,
        trimmed,
    )
    .output()
    .await
    .map_err(|e| format!("yt-dlp error: {e}"))?;

    // Automatic single retry without --cookies-from-browser on Chrome DPAPI / cookie lock error
    if !output.status.success() && cookie_opt.is_some() {
        let first_stderr = String::from_utf8_lossy(&output.stderr);
        if is_cookie_lock_error(&first_stderr) {
            if let Ok(retry_out) =
                build_yt_dlp_analyze_cmd(&bin, caps, node_arg, ff_dir.as_deref(), None, trimmed)
                    .output()
                    .await
            {
                output = retry_out;
            }
        }
    }

    let stderr_str = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let val = parse_last_json_line(&output.stdout).ok_or_else(|| {
        if !stderr_str.is_empty() {
            stderr_str.clone()
        } else if !output.status.success() {
            format!("yt-dlp failed with status {}", output.status)
        } else {
            "yt-dlp returned no valid JSON metadata".to_string()
        }
    })?;

    // Multi-source duration extraction + 4s ffprobe remote stream header fallback
    let mut dur_f64 = extract_multi_source_duration(&val).unwrap_or(0.0);
    if dur_f64 <= 0.0 {
        if let Some((stream_url, headers)) = extract_direct_stream_for_probe(&val) {
            if let Some(probed) =
                probe_remote_stream_duration(&app, &stream_url, headers.as_deref()).await
            {
                dur_f64 = probed;
            }
        }
    }

    let dur = dur_f64.round().max(0.0) as u64;
    let duration_formatted = if dur > 0 {
        format_hms(dur)
    } else {
        val.get("duration_string")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|| "00:00".to_string())
    };

    let title = val
        .get("title")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Media")
        .to_string();

    let uploader = val
        .get("uploader")
        .or_else(|| val.get("channel"))
        .or_else(|| val.get("creator"))
        .or_else(|| val.get("uploader_id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Unknown")
        .to_string();

    let extractor_key = val
        .get("extractor_key")
        .or_else(|| val.get("extractor"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let mut heights: BTreeSet<u64> = BTreeSet::new();
    let mut best_audio_bytes: u64 = 0;
    let mut best_video_by_bucket: HashMap<u64, u64> = HashMap::new();
    let mut best_combined_bytes: u64 = 0;

    let compute_fmt_bytes = |fmt: &serde_json::Value| -> u64 {
        if let Some(sz) = fmt
            .get("filesize")
            .and_then(|v| v.as_u64())
            .or_else(|| fmt.get("filesize_approx").and_then(|v| v.as_u64()))
        {
            if sz > 0 {
                return sz;
            }
        }
        if dur_f64 > 0.0 {
            let tbr = fmt
                .get("tbr")
                .and_then(|v| v.as_f64())
                .or_else(|| fmt.get("vbr").and_then(|v| v.as_f64()))
                .or_else(|| fmt.get("abr").and_then(|v| v.as_f64()))
                .unwrap_or(0.0);
            if tbr > 0.0 {
                return ((tbr * dur_f64 * 1000.0) / 8.0).round() as u64;
            }
        }
        0
    };

    if let Some(arr) = val.get("formats").and_then(|v| v.as_array()) {
        for fmt in arr {
            let vcodec = fmt.get("vcodec").and_then(|v| v.as_str()).unwrap_or("");
            let acodec = fmt.get("acodec").and_then(|v| v.as_str()).unwrap_or("");
            let size = compute_fmt_bytes(fmt);

            if size > best_combined_bytes {
                best_combined_bytes = size;
            }

            if vcodec == "none" && acodec != "none" {
                if size > best_audio_bytes {
                    best_audio_bytes = size;
                }
                continue;
            }
            if vcodec != "none" {
                if let Some(h) = fmt.get("height").and_then(|v| v.as_u64()) {
                    if h >= 144 {
                        heights.insert(h);
                        for bucket in [2160u64, 1440, 1080, 720] {
                            if h <= bucket {
                                let entry = best_video_by_bucket.entry(bucket).or_insert(0);
                                if size > *entry {
                                    *entry = size;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if let Some(h) = val.get("height").and_then(|v| v.as_u64()) {
        if h >= 144 {
            heights.insert(h);
        }
    }
    if best_combined_bytes == 0 {
        best_combined_bytes = compute_fmt_bytes(&val);
    }

    let mut format_sizes: HashMap<String, u64> = HashMap::new();
    if best_audio_bytes > 0 {
        format_sizes.insert("audio".to_string(), best_audio_bytes);
    }
    for bucket in [2160u64, 1440, 1080, 720] {
        if let Some(&v_bytes) = best_video_by_bucket.get(&bucket) {
            if v_bytes > 0 {
                format_sizes.insert(format!("{bucket}p"), v_bytes + best_audio_bytes);
            }
        } else if best_combined_bytes > 0 {
            format_sizes.insert(format!("{bucket}p"), best_combined_bytes);
        }
    }

    let mut formats: Vec<String> = vec!["Best Available".into()];
    for h in heights.into_iter().rev() {
        formats.push(format!("{h}p"));
    }
    formats.push("Audio Only".into());
    formats.push("audio".into());

    let thumb_url = val
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or_else(|| {
            val.get("thumbnails")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.last())
                .and_then(|t| t.get("url"))
                .and_then(|u| u.as_str())
                .map(|s| s.to_string())
        });
    let thumbnail_data_url = match thumb_url {
        Some(ref u) => fetch_thumbnail_as_data_url(u).await.or_else(|| Some(u.clone())),
        None => None,
    };

    Ok(AnalyzeMediaResult {
        title,
        uploader,
        duration_seconds: dur,
        duration_formatted,
        thumbnail_data_url,
        formats,
        format_sizes,
        extractor_key,
        is_estimated_duration: false,
    })
}

async fn run_yt_dlp_cache_clear(bin: &Path) {
    let mut cmd = Command::new(bin);
    cmd.arg("--rm-cache-dir");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.output().await;
}

struct AttemptResult {
    success: bool,
    status_desc: String,
    detected_dest: Option<String>,
    last_stderr: Option<String>,
    all_stderr_joined: String,
}

async fn run_yt_dlp_download_attempt(
    app: &AppHandle,
    children: &Arc<Mutex<HashMap<String, u32>>>,
    active_count: &Arc<AtomicUsize>,
    id: &str,
    mut cmd: Command,
    is_audio_only: bool,
    highest_pct: &mut f64,
) -> Result<AttemptResult, String> {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child: Child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn yt-dlp: {e}"))?;

    active_count.fetch_add(1, Ordering::SeqCst);
    if let Some(pid) = child.id() {
        children.lock().await.insert(id.to_string(), pid);
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let app_out = app.clone();
    let id_out = id.to_string();
    let initial_highest = *highest_pct;
    let stdout_task = tokio::spawn(async move {
        let mut detected_dest: Option<String> = None;
        let mut stream_index: usize = 0;
        let mut last_raw_pct: f64 = 0.0;
        let mut monotonic_pct: f64 = initial_highest;

        if let Some(out) = stdout {
            let mut lines = BufReader::new(out).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Some(dest) = extract_yt_dlp_dest_path(&line) {
                    if line.trim_start().starts_with("[download] Destination:") {
                        if detected_dest.is_some() {
                            stream_index = stream_index.saturating_add(1);
                            last_raw_pct = 0.0;
                        }
                    }
                    detected_dest = Some(dest);
                }

                let trimmed = line.trim();
                let is_post = trimmed.starts_with("[Merger]")
                    || trimmed.starts_with("[ExtractAudio]")
                    || trimmed.starts_with("[Fixup");

                let (mapped_pct, speed, eta_seconds, stage_label) = if is_post {
                    monotonic_pct = monotonic_pct.max(97.0);
                    (
                        Some(monotonic_pct),
                        None,
                        Some(0),
                        Some(if is_audio_only {
                            "Extracting audio…".to_string()
                        } else {
                            "Merging 4K + audio…".to_string()
                        }),
                    )
                } else {
                    let (raw_pct, spd, eta) = parse_yt_dlp_progress(&line);
                    if let Some(rp) = raw_pct {
                        if rp + 10.0 < last_raw_pct && last_raw_pct >= 90.0 {
                            stream_index = stream_index.saturating_add(1);
                        }
                        last_raw_pct = rp;
                        let scaled = if is_audio_only {
                            (rp * 0.94).clamp(0.0, 94.0)
                        } else if stream_index == 0 {
                            (rp * 0.88).clamp(0.0, 88.0)
                        } else {
                            (88.0 + rp * 0.08).clamp(88.0, 96.0)
                        };
                        monotonic_pct = monotonic_pct.max(scaled);
                        let stage = if is_audio_only {
                            "Downloading audio".to_string()
                        } else if stream_index == 0 {
                            "Downloading video".to_string()
                        } else {
                            "Downloading audio".to_string()
                        };
                        (Some(monotonic_pct), spd, eta, Some(stage))
                    } else {
                        (None, spd, eta, None)
                    }
                };

                let _ = app_out.emit(
                    "job-progress",
                    JobProgressEvent {
                        id: id_out.clone(),
                        line,
                        kind: "stdout".to_string(),
                        percent: mapped_pct,
                        speed,
                        eta_seconds,
                        stage_label,
                    },
                );
            }
        }
        (detected_dest, monotonic_pct)
    });

    let app_err = app.clone();
    let id_err = id.to_string();
    let stderr_task = tokio::spawn(async move {
        let mut last_error_line: Option<String> = None;
        let mut recent_err_buf = String::new();
        if let Some(err) = stderr {
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    if recent_err_buf.len() < 4096 {
                        recent_err_buf.push_str(trimmed);
                        recent_err_buf.push('\n');
                    }
                    if trimmed.contains("ERROR:")
                        || trimmed.contains("Error")
                        || trimmed.contains("error:")
                        || last_error_line.is_none()
                    {
                        last_error_line = Some(trimmed.to_string());
                    }
                }
                let _ = app_err.emit(
                    "job-progress",
                    JobProgressEvent {
                        id: id_err.clone(),
                        line,
                        kind: "stderr".to_string(),
                        percent: None,
                        speed: None,
                        eta_seconds: None,
                        stage_label: None,
                    },
                );
            }
        }
        (last_error_line, recent_err_buf)
    });

    let status = child.wait().await.map_err(|e| format!("Wait error: {e}"))?;
    drop(child);

    let (detected_dest, new_highest) = stdout_task.await.unwrap_or((None, initial_highest));
    *highest_pct = new_highest;
    let (last_stderr, all_stderr_joined) = stderr_task.await.unwrap_or((None, String::new()));

    children.lock().await.remove(id);
    active_count.fetch_sub(1, Ordering::SeqCst);

    Ok(AttemptResult {
        success: status.success(),
        status_desc: format!("Process exited with status {}", status),
        detected_dest,
        last_stderr,
        all_stderr_joined,
    })
}

#[tauri::command]
pub async fn download(
    app: AppHandle,
    state: State<'_, ProcessRegistry>,
    id: String,
    url: String,
    format: String,
    container: Option<String>,
    output_template: String,
    cookies_from: String,
) -> Result<(), String> {
    let bin = resolve_binary(&app, "yt-dlp")
        .ok_or_else(|| "yt-dlp.exe not found in app bin directory or PATH".to_string())?;
    let caps = get_yt_dlp_capabilities(&bin).await;
    let node_arg = get_node_runtime_arg().await;
    let ff_dir = resolve_ffmpeg_dir(&app);

    let normalized_out = normalize_output_path(&output_template);
    let out_path = Path::new(&normalized_out);
    let raw_dest_dir = if out_path.is_dir() || out_path.extension().is_none() {
        normalized_out.clone()
    } else {
        out_path
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| normalized_out.clone())
    };
    let dest_dir = normalize_dest_dir(&raw_dest_dir);
    let _ = std::fs::create_dir_all(&dest_dir);

    state.cancelled_ids.lock().await.remove(&id);
    state.job_dirs.lock().await.insert(id.clone(), dest_dir.clone());

    let initial_cookie =
        if !cookies_from.eq_ignore_ascii_case("none") && !cookies_from.trim().is_empty() {
            Some(cookies_from.trim().to_string())
        } else {
            None
        };

    let children = state.children.clone();
    let job_dirs = state.job_dirs.clone();
    let cancelled_ids = state.cancelled_ids.clone();
    let active_count = state.active_count.clone();

    tokio::spawn(async move {
        let mut active_cookie = initial_cookie;
        let mut active_container = container;
        let mut restrict_filenames = false;
        let mut youtube_safari_fallback = false;
        let mut tried_cookie_strip = false;
        let mut tried_403_recovery = false;
        let mut tried_ascii_retry = false;
        let mut tried_mkv_fallback = false;
        let mut highest_pct: f64 = 0.0;

        let is_audio_only = format.trim() == "bestaudio/best"
            || active_container
                .as_deref()
                .map(|s| matches!(s.trim().to_ascii_lowercase().as_str(), "m4a" | "mp3" | "opus"))
                .unwrap_or(false);

        loop {
            if cancelled_ids.lock().await.contains(&id) {
                job_dirs.lock().await.remove(&id);
                return;
            }

            let opts = DownloadAttemptOpts {
                format: &format,
                container: active_container.as_deref(),
                dest_dir: &dest_dir,
                browser_cookies: active_cookie.as_deref(),
                restrict_filenames,
                youtube_safari_fallback,
                url: &url,
            };

            let cmd = build_yt_dlp_download_cmd(&bin, caps, node_arg, ff_dir.as_deref(), &opts);
            match run_yt_dlp_download_attempt(
                &app,
                &children,
                &active_count,
                &id,
                cmd,
                is_audio_only,
                &mut highest_pct,
            )
            .await
            {
                Ok(res) if res.success => {
                    job_dirs.lock().await.remove(&id);
                    let final_path = res.detected_dest.unwrap_or(normalized_out);
                    let exact_dur = probe_duration_seconds(&app, &final_path)
                        .await
                        .map(|d| d.round().max(0.0) as u64);
                    let _ = app.emit(
                        "job-complete",
                        JobCompleteEvent {
                            id,
                            success: true,
                            output_path: final_path,
                            error: None,
                            duration_seconds: exact_dur,
                        },
                    );
                    return;
                }
                Ok(res) => {
                    if cancelled_ids.lock().await.contains(&id) {
                        job_dirs.lock().await.remove(&id);
                        return;
                    }

                    let combined_err = &res.all_stderr_joined;

                    // 1. Chrome DPAPI / cookie lock -> retry once without cookies
                    if !tried_cookie_strip
                        && active_cookie.is_some()
                        && is_cookie_lock_error(combined_err)
                    {
                        tried_cookie_strip = true;
                        active_cookie = None;
                        let _ = app.emit(
                            "job-progress",
                            JobProgressEvent {
                                id: id.clone(),
                                line: "Browser cookie database locked; retrying without cookies…"
                                    .to_string(),
                                kind: "stdout".to_string(),
                                percent: None,
                                speed: None,
                                eta_seconds: None,
                                stage_label: Some("Retrying without cookies…".to_string()),
                            },
                        );
                        continue;
                    }

                    // 2. HTTP 403 / SABR / Sign-in -> clear yt-dlp cache + retry once
                    if !tried_403_recovery && is_403_or_sabr_error(combined_err) {
                        tried_403_recovery = true;
                        run_yt_dlp_cache_clear(&bin).await;
                        if is_youtube_url(&url) {
                            youtube_safari_fallback = true;
                        }
                        if active_cookie.is_some() && is_cookie_lock_error(combined_err) {
                            active_cookie = None;
                        }
                        let _ = app.emit(
                            "job-progress",
                            JobProgressEvent {
                                id: id.clone(),
                                line: "Cleared stale yt-dlp cache; retrying download…".to_string(),
                                kind: "stdout".to_string(),
                                percent: None,
                                speed: None,
                                eta_seconds: None,
                                stage_label: Some("Recovering stream…".to_string()),
                            },
                        );
                        continue;
                    }

                    // 3. Windows Errno 22 / Invalid argument -> retry once with --restrict-filenames
                    if !tried_ascii_retry && is_filename_errno22_error(combined_err) {
                        tried_ascii_retry = true;
                        restrict_filenames = true;
                        let _ = app.emit(
                            "job-progress",
                            JobProgressEvent {
                                id: id.clone(),
                                line: "Retrying with ASCII-safe filenames (--restrict-filenames)…"
                                    .to_string(),
                                kind: "stdout".to_string(),
                                percent: None,
                                speed: None,
                                eta_seconds: None,
                                stage_label: Some("Sanitizing filename…".to_string()),
                            },
                        );
                        continue;
                    }

                    // 4. FFmpeg MP4 merge failure -> fallback to MKV container
                    let is_mp4_target = active_container
                        .as_deref()
                        .map(|s| s.eq_ignore_ascii_case("mp4"))
                        .unwrap_or(false);
                    if !tried_mkv_fallback
                        && !is_audio_only
                        && is_mp4_target
                        && is_mp4_merge_error(combined_err)
                    {
                        tried_mkv_fallback = true;
                        active_container = Some("mkv".to_string());
                        let _ = app.emit(
                            "job-progress",
                            JobProgressEvent {
                                id: id.clone(),
                                line: "MP4 merge unsupported for 4K stream; remuxing to MKV…"
                                    .to_string(),
                                kind: "stdout".to_string(),
                                percent: None,
                                speed: None,
                                eta_seconds: None,
                                stage_label: Some("Remuxing to MKV…".to_string()),
                            },
                        );
                        continue;
                    }

                    job_dirs.lock().await.remove(&id);
                    let _ = app.emit(
                        "job-complete",
                        JobCompleteEvent {
                            id,
                            success: false,
                            output_path: normalized_out,
                            error: Some(res.last_stderr.unwrap_or(res.status_desc)),
                            duration_seconds: None,
                        },
                    );
                    return;
                }
                Err(err) => {
                    job_dirs.lock().await.remove(&id);
                    let _ = app.emit(
                        "job-complete",
                        JobCompleteEvent {
                            id,
                            success: false,
                            output_path: normalized_out,
                            error: Some(err),
                            duration_seconds: None,
                        },
                    );
                    return;
                }
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn start_grab_download(
    app: AppHandle,
    state: State<'_, ProcessRegistry>,
    id: String,
    url: String,
    format: String,
    container: Option<String>,
    output_template: String,
    cookies_from: String,
) -> Result<(), String> {
    download(
        app,
        state,
        id,
        url,
        format,
        container,
        output_template,
        cookies_from,
    )
    .await
}

#[tauri::command]
pub async fn compress(
    app: AppHandle,
    state: State<'_, ProcessRegistry>,
    id: String,
    input: String,
    output: String,
    output_mode: Option<String>,
    compress_enabled: Option<bool>,
    codec: String,
    container: Option<String>,
    hw: String,
    crf: u8,
    scale: Option<u32>,
    audio_format: Option<String>,
    audio_bitrate: Option<String>,
    audio_track: Option<String>,
) -> Result<(), String> {
    let bin = resolve_binary(&app, "ffmpeg")
        .ok_or_else(|| "ffmpeg.exe not found in app bin directory or PATH".to_string())?;

    let normalized_in = normalize_output_path(&input);
    let normalized_out = normalize_output_path(&output);
    ensure_parent_dir(&normalized_out);

    let total_duration = probe_duration_seconds(&app, &normalized_in).await;

    let mode = output_mode.unwrap_or_else(|| "video-audio".to_string());
    let should_compress = compress_enabled.unwrap_or(true);
    let track_choice = audio_track.unwrap_or_else(|| "track-1".to_string());
    let track_map = match track_choice.as_str() {
        "track-2" => "0:a:1?",
        "track-3" => "0:a:2?",
        "all" => "0:a?",
        _ => "0:a:0?",
    };

    let mut cmd = Command::new(bin);
    cmd.args([
        "-y",
        "-hide_banner",
        "-nostats",
        "-progress",
        "pipe:1",
        "-i",
        &normalized_in,
    ]);

    if mode == "audio-only" {
        let single_audio_map = if track_choice == "all" {
            "0:a:0?"
        } else {
            track_map
        };
        let a_fmt = audio_format
            .unwrap_or_else(|| "M4A".to_string())
            .to_uppercase();
        let (a_codec, is_lossless) = match a_fmt.as_str() {
            "MP3" => ("libmp3lame", false),
            "FLAC" => ("flac", true),
            "WAV" => ("pcm_s16le", true),
            "OPUS" => ("libopus", false),
            "AAC" | "M4A" => ("aac", false),
            _ => ("aac", false),
        };
        cmd.args(["-vn", "-map", single_audio_map, "-c:a", a_codec]);
        if !is_lossless {
            let br = audio_bitrate.unwrap_or_else(|| "256".to_string());
            if br != "lossless" {
                cmd.args(["-b:a", &format!("{br}k")]);
            }
        }
        cmd.arg(&normalized_out);
    } else {
        cmd.args(["-map", "0:v:0?"]);
        if mode != "video-only" {
            cmd.args(["-map", track_map]);
        }

        if should_compress {
            let (encoder, is_cpu) = select_video_encoder(&codec, &hw);
            cmd.args(["-c:v", encoder]);

            if codec == "prores" {
                cmd.args(["-profile:v", "3"]);
            } else if codec == "mpeg4" {
                let qscale = ((crf as f32 / 51.0) * 30.0).round().clamp(1.0, 31.0) as u8;
                cmd.args(["-q:v", &qscale.to_string()]);
            } else if is_cpu {
                cmd.args(["-crf", &crf.to_string()]);
                if encoder == "libvpx-vp9" {
                    cmd.args(["-b:v", "0"]);
                }
            } else {
                cmd.args(["-cq", &crf.to_string()]);
            }

            if let Some(height) = scale {
                cmd.args(["-vf", &format!("scale=-2:{height}")]);
            }
        } else {
            cmd.args(["-c:v", "copy"]);
        }

        let container_upper = container
            .unwrap_or_else(|| "MP4".to_string())
            .to_uppercase();
        if mode == "video-only" {
            cmd.arg("-an");
        } else if !should_compress {
            cmd.args(["-c:a", "copy"]);
        } else if container_upper == "WEBM" {
            cmd.args(["-c:a", "libopus"]);
        } else if container_upper == "FLV" {
            cmd.args(["-c:a", "aac", "-ar", "44100"]);
        } else {
            cmd.args(["-c:a", "aac"]);
        }

        if container_upper == "MP4" || container_upper == "MOV" {
            cmd.args(["-movflags", "+faststart"]);
        }

        cmd.arg(&normalized_out);
    }

    let children = state.children.clone();
    let active_count = state.active_count.clone();
    tokio::spawn(async move {
        if let Err(err) = spawn_and_stream(
            app.clone(),
            children,
            active_count,
            id.clone(),
            cmd,
            normalized_out.clone(),
            total_duration,
        )
        .await
        {
            let _ = app.emit(
                "job-complete",
                JobCompleteEvent {
                    id,
                    success: false,
                    output_path: normalized_out,
                    error: Some(err),
                    duration_seconds: None,
                },
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn start_video_shrink(
    app: AppHandle,
    state: State<'_, ProcessRegistry>,
    id: String,
    input: String,
    output: String,
    output_mode: Option<String>,
    compress_enabled: Option<bool>,
    codec: String,
    container: Option<String>,
    hw: String,
    crf: u8,
    scale: Option<u32>,
    audio_format: Option<String>,
    audio_bitrate: Option<String>,
    audio_track: Option<String>,
) -> Result<(), String> {
    compress(
        app,
        state,
        id,
        input,
        output,
        output_mode,
        compress_enabled,
        codec,
        container,
        hw,
        crf,
        scale,
        audio_format,
        audio_bitrate,
        audio_track,
    )
    .await
}

#[tauri::command]
pub async fn convert_image(
    app: AppHandle,
    state: State<'_, ProcessRegistry>,
    id: String,
    input: String,
    output: String,
    format: String,
    quality: u8,
    width: Option<u32>,
    height: Option<u32>,
    strip_metadata: Option<bool>,
) -> Result<(), String> {
    let bin = resolve_binary(&app, "magick")
        .ok_or_else(|| "magick.exe not found in app bin directory or PATH".to_string())?;

    let normalized_in = normalize_output_path(&input);
    let normalized_out = normalize_output_path(&output);
    ensure_parent_dir(&normalized_out);

    let fmt_upper = if format.eq_ignore_ascii_case("keep") {
        Path::new(&normalized_in)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("PNG")
            .to_uppercase()
    } else {
        format.to_uppercase()
    };

    let mut cmd = Command::new(bin);
    cmd.arg(&normalized_in);
    cmd.arg("-auto-orient");

    if strip_metadata.unwrap_or(true) {
        cmd.arg("-strip");
    }

    if let (Some(w), Some(h)) = (width, height) {
        if w > 0 && h > 0 {
            let (final_w, final_h) = if fmt_upper == "ICO" {
                (w.min(256), h.min(256))
            } else {
                (w, h)
            };
            cmd.args(["-resize", &format!("{final_w}x{final_h}!")]);
        }
    }

    if matches!(
        fmt_upper.as_str(),
        "JPG" | "JPEG" | "WEBP" | "AVIF" | "HEIC" | "PDF" | "TIFF" | "EPS"
    ) {
        cmd.args(["-quality", &quality.clamp(1, 100).to_string()]);
    }

    cmd.arg(&normalized_out);

    let children = state.children.clone();
    let active_count = state.active_count.clone();
    tokio::spawn(async move {
        if let Err(err) = spawn_and_stream(
            app.clone(),
            children,
            active_count,
            id.clone(),
            cmd,
            normalized_out.clone(),
            None,
        )
        .await
        {
            let _ = app.emit(
                "job-complete",
                JobCompleteEvent {
                    id,
                    success: false,
                    output_path: normalized_out,
                    error: Some(err),
                    duration_seconds: None,
                },
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn start_image_convert(
    app: AppHandle,
    state: State<'_, ProcessRegistry>,
    id: String,
    input: Option<String>,
    inputs: Option<Vec<String>>,
    output: String,
    format: String,
    quality: u8,
    width: Option<u32>,
    height: Option<u32>,
    strip_metadata: Option<bool>,
    combine: Option<bool>,
) -> Result<(), String> {
    if combine.unwrap_or(false) {
        let input_list = inputs.unwrap_or_default();
        if input_list.is_empty() {
            return Err("No input images provided for combine conversion".to_string());
        }
        let bin = resolve_binary(&app, "magick")
            .ok_or_else(|| "magick.exe not found in app bin directory or PATH".to_string())?;
        let normalized_out = normalize_output_path(&output);
        ensure_parent_dir(&normalized_out);
        let fmt_upper = format.to_uppercase();

        let mut cmd = Command::new(bin);
        for item in input_list {
            cmd.arg(normalize_output_path(&item));
        }
        cmd.arg("-auto-orient");
        if strip_metadata.unwrap_or(true) {
            cmd.arg("-strip");
        }
        if matches!(
            fmt_upper.as_str(),
            "JPG" | "JPEG" | "WEBP" | "AVIF" | "HEIC" | "PDF" | "TIFF"
        ) {
            cmd.args(["-quality", &quality.clamp(1, 100).to_string()]);
        }
        cmd.arg(&normalized_out);

        let children = state.children.clone();
        let active_count = state.active_count.clone();
        tokio::spawn(async move {
            if let Err(err) = spawn_and_stream(
                app.clone(),
                children,
                active_count,
                id.clone(),
                cmd,
                normalized_out.clone(),
                None,
            )
            .await
            {
                let _ = app.emit(
                    "job-complete",
                    JobCompleteEvent {
                        id,
                        success: false,
                        output_path: normalized_out,
                        error: Some(err),
                        duration_seconds: None,
                    },
                );
            }
        });
        return Ok(());
    }

    let single_input = input
        .or_else(|| {
            inputs.and_then(|mut list| {
                if list.is_empty() {
                    None
                } else {
                    Some(list.remove(0))
                }
            })
        })
        .ok_or_else(|| "Missing input image path".to_string())?;

    convert_image(
        app,
        state,
        id,
        single_input,
        output,
        format,
        quality,
        width,
        height,
        strip_metadata,
    )
    .await
}

#[tauri::command]
pub async fn start_image_shrink(
    app: AppHandle,
    state: State<'_, ProcessRegistry>,
    id: String,
    input: String,
    output: String,
    quality: u8,
    max_edge: Option<u32>,
    strip_metadata: Option<bool>,
) -> Result<(), String> {
    let bin = resolve_binary(&app, "magick")
        .ok_or_else(|| "magick.exe not found in app bin directory or PATH".to_string())?;

    let normalized_in = normalize_output_path(&input);
    let normalized_out = normalize_output_path(&output);
    ensure_parent_dir(&normalized_out);

    let mut cmd = Command::new(bin);
    cmd.arg(&normalized_in);
    cmd.arg("-auto-orient");

    if strip_metadata.unwrap_or(true) {
        cmd.arg("-strip");
    }

    if let Some(edge) = max_edge {
        if edge > 0 {
            cmd.args(["-resize", &format!("{edge}x{edge}>")]);
        }
    }

    let clamped_q = quality.clamp(10, 95);
    cmd.args(["-quality", &clamped_q.to_string()]);
    cmd.arg(&normalized_out);

    let children = state.children.clone();
    let active_count = state.active_count.clone();
    tokio::spawn(async move {
        if let Err(err) = spawn_and_stream(
            app.clone(),
            children,
            active_count,
            id.clone(),
            cmd,
            normalized_out.clone(),
            None,
        )
        .await
        {
            let _ = app.emit(
                "job-complete",
                JobCompleteEvent {
                    id,
                    success: false,
                    output_path: normalized_out,
                    error: Some(err),
                    duration_seconds: None,
                },
            );
        }
    });

    Ok(())
}

fn parse_ffprobe_fps(raw: Option<&str>) -> u32 {
    if let Some(rate) = raw {
        if let Some((num_s, den_s)) = rate.split_once('/') {
            let num = num_s.trim().parse::<f64>().unwrap_or(0.0);
            let den = den_s.trim().parse::<f64>().unwrap_or(1.0);
            if num > 0.0 && den > 0.0 {
                return (num / den).round().clamp(1.0, 240.0) as u32;
            }
        } else if let Ok(v) = rate.trim().parse::<f64>() {
            if v > 0.0 {
                return v.round().clamp(1.0, 240.0) as u32;
            }
        }
    }
    60
}

fn is_audio_extension(name: &str) -> bool {
    matches!(
        Path::new(name)
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("mp3" | "m4a" | "wav" | "flac" | "opus" | "aac" | "ogg")
    )
}

#[tauri::command]
pub async fn inspect_local_video(
    app: AppHandle,
    path: String,
) -> Result<LocalVideoInspectResult, String> {
    let normalized = normalize_output_path(&path);
    let size_bytes = std::fs::metadata(&normalized).map(|m| m.len()).unwrap_or(0);
    let name = Path::new(&normalized)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("video.mp4")
        .to_string();
    let audio_ext = is_audio_extension(&name);

    if let Some(ffprobe) = resolve_binary(&app, "ffprobe") {
        let mut cmd = Command::new(ffprobe);
        cmd.args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            &normalized,
        ]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        if let Ok(output) = cmd.output().await {
            if output.status.success() {
                if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&output.stdout) {
                    let dur_f = val
                        .get("format")
                        .and_then(|f| f.get("duration"))
                        .and_then(|d| d.as_str())
                        .and_then(|s| s.parse::<f64>().ok())
                        .unwrap_or(0.0);
                    let dur = dur_f.round().max(0.0) as u64;
                    let streams = val.get("streams").and_then(|s| s.as_array());

                    let vstream = streams.and_then(|arr| {
                        arr.iter()
                            .find(|st| st.get("codec_type").and_then(|t| t.as_str()) == Some("video"))
                    });
                    let mut audio_tracks: Vec<MuxAudioTrackResult> = streams
                        .map(|arr| {
                            arr.iter()
                                .filter(|st| {
                                    st.get("codec_type").and_then(|t| t.as_str()) == Some("audio")
                                })
                                .enumerate()
                                .map(|(idx, st)| {
                                    let a_codec = st
                                        .get("codec_name")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("AAC")
                                        .to_uppercase();
                                    let lang = st
                                        .get("tags")
                                        .and_then(|t| t.get("language"))
                                        .and_then(|l| l.as_str())
                                        .unwrap_or("und")
                                        .to_string();
                                    let channels = st
                                        .get("channel_layout")
                                        .and_then(|c| c.as_str())
                                        .map(|s| s.to_string())
                                        .unwrap_or_else(|| {
                                            let ch = st
                                                .get("channels")
                                                .and_then(|v| v.as_u64())
                                                .unwrap_or(2);
                                            if ch <= 1 {
                                                "Mono".to_string()
                                            } else if ch == 2 {
                                                "2.0".to_string()
                                            } else {
                                                format!("{ch}ch")
                                            }
                                        });
                                    MuxAudioTrackResult {
                                        index: idx,
                                        label: format!(
                                            "Track {} · {} ({})",
                                            idx + 1,
                                            a_codec,
                                            channels
                                        ),
                                        language: lang,
                                        codec: a_codec,
                                        channels,
                                    }
                                })
                                .collect()
                        })
                        .unwrap_or_default();

                    let is_audio_only = vstream.is_none() || audio_ext;
                    if audio_tracks.is_empty() && is_audio_only {
                        audio_tracks.push(MuxAudioTrackResult {
                            index: 0,
                            label: "Track 1 · Audio (Stereo)".to_string(),
                            language: "und".to_string(),
                            codec: "AAC".to_string(),
                            channels: "2.0".to_string(),
                        });
                    }

                    let width = if is_audio_only {
                        0
                    } else {
                        vstream
                            .and_then(|s| s.get("width"))
                            .and_then(|v| v.as_u64())
                            .unwrap_or(1920) as u32
                    };
                    let height = if is_audio_only {
                        0
                    } else {
                        vstream
                            .and_then(|s| s.get("height"))
                            .and_then(|v| v.as_u64())
                            .unwrap_or(1080) as u32
                    };
                    let fps = if is_audio_only {
                        0
                    } else {
                        parse_ffprobe_fps(
                            vstream
                                .and_then(|s| s.get("r_frame_rate"))
                                .and_then(|v| v.as_str()),
                        )
                    };
                    let codec = if is_audio_only {
                        audio_tracks
                            .first()
                            .map(|t| t.codec.clone())
                            .unwrap_or_else(|| "AAC".to_string())
                    } else {
                        vstream
                            .and_then(|s| s.get("codec_name"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("H.264")
                            .to_uppercase()
                    };

                    let thumbnail_url = if is_audio_only {
                        String::new()
                    } else {
                        extract_video_thumbnail_data_url(&app, &normalized, dur)
                            .await
                            .unwrap_or_default()
                    };

                    return Ok(LocalVideoInspectResult {
                        name,
                        path: normalized,
                        size_bytes,
                        duration_seconds: dur,
                        duration_formatted: format_hms(dur),
                        codec,
                        fps,
                        width,
                        height,
                        thumbnail_url,
                        audio_tracks,
                        is_audio_only,
                    });
                }
            }
        }
    }

    Ok(LocalVideoInspectResult {
        name: name.clone(),
        path: normalized,
        size_bytes,
        duration_seconds: 0,
        duration_formatted: "00:00".to_string(),
        codec: if audio_ext {
            Path::new(&name)
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("AUDIO")
                .to_uppercase()
        } else {
            "H.264".to_string()
        },
        fps: if audio_ext { 0 } else { 60 },
        width: if audio_ext { 0 } else { 1920 },
        height: if audio_ext { 0 } else { 1080 },
        thumbnail_url: String::new(),
        audio_tracks: vec![MuxAudioTrackResult {
            index: 0,
            label: "Track 1 · Main Audio (Stereo)".to_string(),
            language: "und".to_string(),
            codec: "AAC".to_string(),
            channels: "2.0".to_string(),
        }],
        is_audio_only: audio_ext,
    })
}

#[tauri::command]
pub async fn inspect_local_images(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<Vec<LocalImageInspectResult>, String> {
    let magick = resolve_binary(&app, "magick");
    let mut results = Vec::with_capacity(paths.len());

    for (idx, raw_path) in paths.into_iter().enumerate() {
        let normalized = normalize_output_path(&raw_path);
        let size_bytes = std::fs::metadata(&normalized).map(|m| m.len()).unwrap_or(0);
        let p = Path::new(&normalized);
        let name = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("image.png")
            .to_string();
        let format = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("PNG")
            .to_uppercase();

        let mut width: u32 = 1600;
        let mut height: u32 = 1200;
        let mut preview_url = String::new();

        if let Some(ref bin) = magick {
            let mut cmd = Command::new(bin);
            cmd.args(["identify", "-format", "%w %h", &normalized]);
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            if let Ok(out) = cmd.output().await {
                if out.status.success() {
                    let txt = String::from_utf8_lossy(&out.stdout);
                    let mut parts = txt.split_whitespace();
                    if let (Some(w_str), Some(h_str)) = (parts.next(), parts.next()) {
                        width = w_str.parse::<u32>().unwrap_or(1600);
                        height = h_str.parse::<u32>().unwrap_or(1200);
                    }
                }
            }

            if let Some(data_url) = extract_image_preview_data_url(bin, &normalized).await {
                preview_url = data_url;
            }
        }

        results.push(LocalImageInspectResult {
            id: format!("img-native-{idx}-{}", size_bytes),
            name,
            path: normalized,
            size_bytes,
            format,
            width,
            height,
            preview_url,
        });
    }

    Ok(results)
}

#[tauri::command]
pub async fn pick_destination_folder(
    app: AppHandle,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || {
        let mut builder = app_clone.dialog().file();
        if let Some(ref dp) = default_path {
            let normalized = normalize_output_path(dp);
            let p = Path::new(&normalized);
            if p.is_dir() {
                builder = builder.set_directory(p);
            }
        }
        let picked = builder.blocking_pick_folder();
        Ok(picked.map(|fp| fp.to_string()))
    })
    .await
    .map_err(|e| format!("Folder picker failed: {e}"))?
}

#[tauri::command]
pub async fn open_saved_file(app: AppHandle, path: String) -> Result<(), String> {
    let normalized = normalize_output_path(&path);
    if app.opener().open_path(&normalized, None::<&str>).is_ok() {
        return Ok(());
    }

    #[cfg(windows)]
    {
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", &normalized]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&normalized)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&normalized)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn open_saved_folder(path: String) -> Result<(), String> {
    let normalized = normalize_output_path(&path);
    #[cfg(windows)]
    {
        let mut cmd = Command::new("explorer");
        if Path::new(&normalized).is_file() {
            cmd.arg(format!("/select,{normalized}"));
        } else {
            cmd.arg(&normalized);
        }
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&normalized)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&normalized)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn check_engine_updates(
    app: AppHandle,
    engine_mgr: State<'_, EngineManager>,
    registry: State<'_, ProcessRegistry>,
    engine_id: String,
) -> Result<EngineUpdateResult, String> {
    if registry.has_active_jobs() {
        let versions = read_versions(&app);
        let current = match engine_id.as_str() {
            "yt-dlp" => versions.yt_dlp.clone(),
            "ffmpeg" => versions.ffmpeg_version.clone(),
            _ => versions.imagemagick.clone(),
        };
        return Ok(EngineUpdateResult {
            has_update: false,
            latest_version: current.clone(),
            current_version: current,
            versions: EngineVersionsSummary {
                yt_dlp: versions.yt_dlp,
                ffmpeg: versions.ffmpeg_version,
                magick: versions.imagemagick,
            },
        });
    }

    let _guard = engine_mgr.update_lock.lock().await;

    let res = match engine_id.as_str() {
        "yt-dlp" => engines::update_yt_dlp(&app).await,
        "ffmpeg" => engines::update_ffmpeg(&app).await,
        _ => engines::update_imagemagick(&app).await,
    };

    let fresh = engines::refresh_installed_versions(&app).await;
    let current = match engine_id.as_str() {
        "yt-dlp" => fresh.yt_dlp.clone(),
        "ffmpeg" => fresh.ffmpeg_version.clone(),
        _ => fresh.imagemagick.clone(),
    };

    match res {
        Ok((updated, latest_version)) => Ok(EngineUpdateResult {
            has_update: updated,
            latest_version: if latest_version.is_empty() {
                current.clone()
            } else {
                latest_version
            },
            current_version: current,
            versions: EngineVersionsSummary {
                yt_dlp: fresh.yt_dlp,
                ffmpeg: fresh.ffmpeg_version,
                magick: fresh.imagemagick,
            },
        }),
        Err(err) => Err(err),
    }
}

#[tauri::command]
pub fn save_downloads_history(
    app: AppHandle,
    items: Vec<serde_json::Value>,
) -> Result<(), String> {
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let history_path = dir.join("history.json");
        let serialized = serde_json::to_string_pretty(&items).map_err(|e| e.to_string())?;
        std::fs::write(history_path, serialized).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn cancel_job(state: State<'_, ProcessRegistry>, id: String) -> Result<(), String> {
    state.cancelled_ids.lock().await.insert(id.clone());
    let pid_opt = state.children.lock().await.remove(&id);
    if let Some(pid) = pid_opt {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let mut kill_cmd = std::process::Command::new("taskkill");
            kill_cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
            kill_cmd.creation_flags(CREATE_NO_WINDOW);
            let _ = kill_cmd.output();
        }
        #[cfg(not(windows))]
        {
            let _ = std::process::Command::new("kill")
                .args(["-9", &pid.to_string()])
                .output();
        }
    }

    if let Some(dir) = state.job_dirs.lock().await.remove(&id) {
        // Brief pause for Windows file handle release, then clean up .part / .ytdl files
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                        let lower = name.to_ascii_lowercase();
                        if lower.ends_with(".part") || lower.ends_with(".ytdl") {
                            let _ = std::fs::remove_file(&p);
                        }
                    }
                }
            }
        }
    }

    Ok(())
}
