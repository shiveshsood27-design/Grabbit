mod commands;
mod engines;

use commands::ProcessRegistry;
use engines::EngineManager;
use std::sync::atomic::Ordering;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ProcessRegistry::default())
        .manage(EngineManager::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let app_handle = app.handle().clone();
            let engine_mgr = app.state::<EngineManager>().inner().clone();
            let active_count = app.state::<ProcessRegistry>().active_count.clone();

            tauri::async_runtime::spawn(async move {
                // 1. Ensure engines are extracted to %LocalAppData%\Grabbit\bin\ and versions.json written
                let _ = engines::init_engines(&app_handle, &engine_mgr).await;

                // 2. Silent auto-updater: wait 4 seconds after startup, then check if >12h elapsed
                tokio::time::sleep(std::time::Duration::from_secs(4)).await;
                engines::run_silent_auto_update_if_due(
                    app_handle.clone(),
                    engine_mgr,
                    move || active_count.load(Ordering::SeqCst) > 0,
                )
                .await;
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::check_binaries,
            commands::get_hardware_capabilities,
            commands::analyze_media,
            commands::download,
            commands::start_grab_download,
            commands::compress,
            commands::start_video_shrink,
            commands::convert_image,
            commands::start_image_convert,
            commands::start_image_shrink,
            commands::inspect_local_video,
            commands::inspect_local_images,
            commands::pick_destination_folder,
            commands::open_saved_file,
            commands::open_saved_folder,
            commands::check_engine_updates,
            commands::save_downloads_history,
            commands::cancel_job
        ])
        .run(tauri::generate_context!())
        .expect("error while running Grabbit Tauri application");
}
