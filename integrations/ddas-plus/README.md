# DDAS PLUS in Anno

Open DDAS PLUS from the Plugins page in the Anno sidebar. Its registration and native drop forwarding live in `js/plugins/ddas-plus.js`. The shared host in `js/plugins/host.js` manages the catalog, routes, and mounted instances. Changing Anno pages keeps the workbench mounted so the current task, dialogs and unsaved input remain available. The Python backend is hosted by Anno and uses its own DDAS settings, logs and Chrome profiles under the Anno data directory.

The imported workbench and Python modules are based on DDAS PLUS 2.1.10 (`fb78b14`). Anno provides the local HTTP bridge and native file selection. The workbench updates with Anno.

The production UI is committed under `assets/ddas-plus`. After changing the frontend, run `npm install` and `npm run build` from this directory's `frontend` subdirectory. The Tauri staging script copies the production UI and Python modules with the rest of the application.

Run the API checks from the repository root after installing Anno's `requirements.txt`.

```sh
python -m unittest discover -s tests -p test_ddas_plus_api.py
```

The direct-opening macOS workbench uses `native/main.rs` in the Tauri test shell. Build it with the shell's `tauri`, `tauri-plugin-dialog`, `tauri-plugin-updater`, `uuid` and `serde_json` dependencies. The shell reuses the updater modules in `src-tauri/src`; preserve their relative paths when staging it. The shell sends native file-drop positions and paths to Anno, which forwards them to the active DDAS image zone. The shell is bundled with the same staged Python and web assets.

On macOS, DDAS file and folder pickers open as sheets attached to the Anno window. Cancel returns to the DDAS workbench without changing the selected paths.
