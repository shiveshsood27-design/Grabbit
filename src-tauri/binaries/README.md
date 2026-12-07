# Grabbit Bundled Windows Binaries

Place the portable x64 Windows binaries in this directory before running `cargo tauri build`:

- `yt-dlp.exe` — https://github.com/yt-dlp/yt-dlp/releases/latest
- `ffmpeg.exe` & `ffprobe.exe` — https://www.gyan.dev/ffmpeg/builds/
- `magick.exe` — https://imagemagick.org/script/download.php#windows (portable Q16 x64)

At runtime, `resolve_binary` checks this bundled `binaries/` directory first and falls back to the system `PATH`.
