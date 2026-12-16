use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=../integrations/ddas-plus/native/todo_system.m");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let output = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
        let object = output.join("todo_system.o");
        let archive = output.join("libanno_todo_system.a");
        let compiled = Command::new("xcrun")
            .args([
                "clang",
                "-fobjc-arc",
                "-fblocks",
                "-c",
                "../integrations/ddas-plus/native/todo_system.m",
                "-o",
            ])
            .arg(&object)
            .status()
            .expect("Run Xcode clang");
        assert!(compiled.success(), "Compile macOS todo integration");
        let archived = Command::new("xcrun")
            .args(["ar", "rcs"])
            .arg(&archive)
            .arg(&object)
            .status()
            .expect("Run Xcode ar");
        assert!(archived.success(), "Archive macOS todo integration");
        println!("cargo:rustc-link-search=native={}", output.display());
        println!("cargo:rustc-link-lib=static=anno_todo_system");
        for framework in ["Foundation", "AppKit", "QuartzCore", "EventKit", "UserNotifications"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    let attributes = tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["anno_sticky", "autostart_enabled", "set_autostart"]),
    );
    tauri_build::try_build(attributes).expect("Build Anno Tauri permissions");
}
