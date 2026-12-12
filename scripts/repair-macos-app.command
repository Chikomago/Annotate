#!/bin/bash
set -u

app="/Applications/Anno.app"
if [[ ! -d "$app" && -d "$HOME/Applications/Anno.app" ]]; then
    app="$HOME/Applications/Anno.app"
fi

if [[ ! -d "$app" ]]; then
    echo "请先把 Anno 拖到「应用程序」文件夹，再双击修复。"
    exit 1
fi

bundle_id=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Contents/Info.plist" 2>/dev/null)
case "$bundle_id" in
    com.alan.annotate|com.meiyu.anno) ;;
    *)
        echo "应用程序文件夹里的 Anno 标识不匹配。请从此镜像重新安装后再试。"
        exit 1
        ;;
esac

if ! /usr/bin/xattr -dr com.apple.quarantine "$app"; then
    echo "无法移除 Anno 的下载隔离标记。请确认当前账户可以修改这个应用。"
    exit 1
fi

echo "已清除 Anno 的下载隔离标记，正在打开 Anno。"
/usr/bin/open "$app"
