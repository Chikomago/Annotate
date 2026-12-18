use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=../integrations/ddas-plus/native/todo_system.m");
    println!("cargo:rerun-if-changed=../integrations/ddas-plus/native/vault_enclave.swift");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let output = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
        let swift_object = output.join("vault_enclave.o");
        let swift_archive = output.join("libanno_vault_enclave.a");
        let architecture = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
            Ok("aarch64") => "arm64",
            _ => "x86_64",
        };
        let deployment = env::var("MACOSX_DEPLOYMENT_TARGET").unwrap_or_else(|_| "11.0".into());
        let target = format!("{architecture}-apple-macosx{deployment}");
        let swift = Command::new("xcrun")
            .args([
                "swiftc",
                "-parse-as-library",
                "-emit-object",
                "-target",
                &target,
                "../integrations/ddas-plus/native/vault_enclave.swift",
                "-o",
            ])
            .arg(&swift_object)
            .arg("-module-cache-path")
            .arg(output.join("swift-module-cache"))
            .status()
            .expect("Run Swift compiler");
        assert!(swift.success(), "Compile Secure Enclave integration");
        let archived = Command::new("ar")
            .args(["rcs"])
            .arg(&swift_archive)
            .arg(&swift_object)
            .status()
            .expect("Archive Secure Enclave integration");
        assert!(archived.success(), "Archive Secure Enclave integration");
        let swiftc = Command::new("xcrun")
            .args(["--find", "swiftc"])
            .output()
            .expect("Find Swift runtime");
        assert!(swiftc.status.success(), "Find Swift runtime");
        let compiler = PathBuf::from(String::from_utf8(swiftc.stdout).expect("Swift path").trim());
        let library = compiler
            .parent()
            .and_then(|bin| bin.parent())
            .expect("Swift toolchain")
            .join("lib/swift/macosx");
        println!("cargo:rustc-link-search=native={}", library.display());
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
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
        println!("cargo:rustc-link-lib=static=anno_vault_enclave");
        for framework in [
            "Foundation",
            "AppKit",
            "QuartzCore",
            "EventKit",
            "UserNotifications",
            "Security",
            "LocalAuthentication",
            "CryptoKit",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "anno_sticky",
            "autostart_enabled",
            "set_autostart",
            "anno_vault_touch_id",
            "anno_vault_forget_device_key",
        ]));
    tauri_build::try_build(attributes).expect("Build Anno Tauri permissions");
}
