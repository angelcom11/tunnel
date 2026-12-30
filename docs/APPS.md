# 📲 터널관리 앱 — 웹 · Windows · Android · iOS

한 화면(서버의 `/tunnel`)을 네 곳에서 씁니다. 도면 분석은 늘 서버가 하므로 **어느 기기에서 열어도 결과가 같습니다.**

| 기기 | 방법 | 만드는 곳 |
|---|---|---|
| 🌐 웹 | 브라우저로 `https://서버/tunnel` | 바로 (서비스 워커 `public/sw.js` — 다시 열 때 화면 파일을 보관본에서) |
| 🌐 웹 앱 설치 | 크롬·엣지 주소창의 설치 버튼, 안드로이드 '홈 화면에 추가', 아이폰 사파리 '공유 → 홈 화면에 추가' | 바로 (`/tunnel/manifest.webmanifest`) |
| 🪟 Windows | 설치 파일(.exe) | `apps/tauri` → GitHub Actions `apps` (windows-latest) |
| 🤖 Android | APK | `apps/tauri` → GitHub Actions `apps` (러너에 깔린 Android SDK · NDK) |
| 🍎 iOS | IPA (Apple 개발자 계정 필요) | `apps/tauri` → GitHub Actions `apps` (macos-latest) |

## 앱 껍데기 (`apps/tauri`, Tauri 2)

| 파일 | 내용 |
|---|---|
| `ui/index.html` · `ui/main.js` | 처음 한 번 서버 주소를 넣으면 `/healthz`로 확인하고 저장 → 그 서버의 `/tunnel`을 엶. `#reset`으로 주소를 다시 넣음 |
| `src-tauri/tauri.conf.json` | 이름 '터널관리', 식별자 `io.github.angelcom11.tunnel`, Android 8.0(API 26)+, iOS 15+, Windows WebView2 자동 설치 |
| `src-tauri/src/lib.rs` | 앱 시작만. 원격 화면에는 앱 권한(파일·셸 등)을 열지 않음 |
| `src-tauri/capabilities/default.json` | `core:default` 만 |

서버 주소는 저장소에 넣지 않습니다(공개 저장소). 앱을 처음 열 때 넣습니다.

## 만들기

GitHub에서 **Actions → apps → Run workflow**(또는 `v*` 태그 push) → 끝나면 실행 페이지 Artifacts에서 받습니다.

| 결과물 | 서명 |
|---|---|
| `tunnel-windows` (.exe NSIS — MSI는 한글 이름을 못 써서 만들지 않음) | 서명 없음 — 처음 실행 때 SmartScreen 경고가 뜰 수 있음 (코드 서명 인증서가 있으면 추가) |
| `tunnel-android` (.apk, arm64·armv7 릴리스) | 저장소 비밀값 `ANDROID_KEYSTORE`(.jks를 base64)·`ANDROID_KEY_PASS`(키 별칭 `tunnel`)가 있으면 그 키 — 앱 업데이트가 이어짐. 없으면 빌드마다 임시 키(새 판은 지우고 다시 설치) |
| `tunnel-ios` | 저장소 비밀값 `APPLE_DEVELOPMENT_TEAM`이 있으면 기기용 IPA, 없으면 시뮬레이터용 |

로컬에서 만들 때 (Rust · Node 22 필요):

```bash
cd apps/tauri && npm install
npx tauri icon ../../public/static/tunnel/icons/E/icon-512.png
npx tauri build                                   # 지금 OS용 (Windows에서 .exe/.msi)
npx tauri android init && npx tauri android build --apk   # ANDROID_HOME · NDK_HOME 필요
npx tauri ios init && npx tauri ios build         # macOS + Xcode
# Linux 에서 Windows 설치 파일: rustup target add x86_64-pc-windows-msvc && cargo install cargo-xwin (+ nsis·lld·clang)
npx tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis
```

시험해 본 것 (2026-12-30): Linux 서버에서 Windows 설치 파일(3.5 MB, NSIS)과 Android APK(9.9 MB, arm64·armv7, 권한은 INTERNET 하나)를 만들었고, 시작 화면은 잘못된 주소 → 오류 문구, 맞는 주소 → `/tunnel` 화면으로 넘어가는 것을 확인했습니다. iOS 는 macOS 가 있어야 해서 GitHub Actions 로만 만듭니다.

## 기기별 화면 속도

| 기기 | 3D 그리기 |
|---|---|
| 그래픽 카드가 있는 PC | 기기 GPU (WebGL2) |
| 약한 PC·휴대폰 | 🖥️ 그리기 장치 → 서버 GPU (tunnel-render가 그려 영상으로 보냄) |
| iOS (WKWebView) | WebGL2 — 사파리와 같음. 큰 3D는 서버 GPU 권장 |
