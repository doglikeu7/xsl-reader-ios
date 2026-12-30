#!/usr/bin/env bash
# Build an IPA from the bundled WKWebView shell. Run on macOS with Xcode 16+ (iOS 18 SDK).
#   bash build-ipa.sh                       -> unsigned IPA (sign later with Sideloadly)
#   TEAM_ID=ABCDE12345 bash build-ipa.sh    -> archive signed with automatic development signing
# Optional: BUNDLE_ID=com.yourname.xslreader OUT_DIR=./build
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="XslReader"
OUT_DIR="${OUT_DIR:-$PWD/build}"
BUNDLE_ID="${BUNDLE_ID:-local.xslreader.mobile}"
TEAM_ID="${TEAM_ID:-}"

if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "需要在 macOS + Xcode（建议 Xcode 16 或更新，含 iOS 18 SDK）上运行本脚本。" >&2
  exit 1
fi
if ! command -v xcodegen >/dev/null 2>&1; then
  echo "未找到 xcodegen。请先执行：brew install xcodegen" >&2
  exit 1
fi

echo "→ 同步 ../mobile 到 XslReader/web"
rm -rf XslReader/web
cp -R ../mobile XslReader/web

echo "→ 生成 Xcode 工程"
xcodegen generate

mkdir -p "$OUT_DIR"
ARCHIVE="$OUT_DIR/$APP_NAME.xcarchive"
rm -rf "$ARCHIVE"

XB_ARGS=(-project XslReader.xcodeproj -scheme XslReader -configuration Release -destination 'generic/platform=iOS' -archivePath "$ARCHIVE" PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID")

if [ -n "$TEAM_ID" ]; then
  echo "→ 归档（自动签名，Team: $TEAM_ID）"
  xcodebuild "${XB_ARGS[@]}" DEVELOPMENT_TEAM="$TEAM_ID" CODE_SIGN_STYLE=Automatic archive
  SUFFIX="signed"
else
  echo "→ 归档（不签名；之后用 Sideloadly + Apple ID 自签安装）"
  xcodebuild "${XB_ARGS[@]}" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" archive
  SUFFIX="unsigned"
fi

APP="$ARCHIVE/Products/Applications/$APP_NAME.app"
if [ ! -d "$APP" ]; then
  echo "未找到归档产物：$APP" >&2
  exit 1
fi

PKG="$OUT_DIR/package"
rm -rf "$PKG"
mkdir -p "$PKG/Payload"
cp -R "$APP" "$PKG/Payload/"
IPA="$OUT_DIR/$APP_NAME-$SUFFIX.ipa"
rm -f "$IPA"
(cd "$PKG" && zip -qry "$IPA" Payload)

echo "完成：$IPA"
if [ -z "$TEAM_ID" ]; then
  echo "这是未签名 IPA，请在 Windows 上用 Sideloadly 登录 Apple ID 自签安装到 iPhone 15 Pro。"
else
  echo "已用开发证书归档签名，可直接用 Xcode / Apple Configurator / Sideloadly 安装（设备需在描述文件内）。"
fi
