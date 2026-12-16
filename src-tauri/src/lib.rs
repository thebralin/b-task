use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};

pub mod lansync;
mod sync;

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Второй запуск просто поднимает уже открытое окно.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .manage(sync::SyncState::default())
        .invoke_handler(tauri::generate_handler![
            sync::lansync_init,
            sync::lansync_status,
            sync::lansync_set_enabled,
            sync::lansync_rename,
            sync::lansync_pair_host,
            sync::lansync_pair_cancel,
            sync::lansync_pair_join,
            sync::lansync_adopt,
            sync::lansync_unpair,
            sync::lansync_sync_now,
            sync::lansync_resolve,
        ])
        .setup(|app| {
            let open = MenuItem::with_id(app, "open", "Открыть BTasks", true, None::<&str>)?;
            let quick = MenuItem::with_id(app, "quick", "Быстрая задача", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Выйти", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quick, &quit])?;

            let mut tray = TrayIconBuilder::with_id("btasks-tray")
                .tooltip("BTasks")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    // Окно быстрого ввода открывает фронтенд: ему нужно передать контекст.
                    "quick" => {
                        let _ = app.emit("tray-quick-add", ());
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        // Крестик прячет окно в трей: хоткей и напоминания продолжают работать.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("не удалось запустить BTasks");
}
