# 💻 터널관리 PC (자체실행판)

웹(서버)판과 같은 화면과 도면 엔진을 **내 PC 하나에서** 돌리는 판입니다. 로그인·현장 관리가 없습니다. 지금은 Windows 판만 있습니다.

| 부분 | 내용 |
|---|---|
| 뼈대 (Rust) | `apps/desktop/src-tauri` — Tauri 2 창 + 127.0.0.1 빈 포트에 화면·API(axum). 도면 엔진을 띄우고, 앱이 꺼지면 엔진도 꺼집니다. |
| 자체 DB | SQLite 한 파일(`tunnel.db`, 프로그램 안에 들어 있어 설치가 필요 없음, WAL). 설정·연결한 폴더·불러온 파일(크기·고친 시각)을 둡니다. 도면 추출 결과는 엔진이 서버판과 같은 형식으로 파일마다 둡니다. |
| 🔗 폴더 연결 | 📁 도면 파일 카드의 **🔗 폴더 연결** → 폴더 고르기. 하위 폴더까지 DWG·DXF·문서(xlsx·xls·csv·pdf·hwp)·측량(TPF·TMF)을 읽습니다. 바뀐 파일만 다시 읽고, 폴더에서 없어진 파일은 목록에서 뺍니다. 원본 파일은 바꾸지 않습니다. 켤 때마다 한 번 맞춥니다. 불러온 도면은 ⚙️ 변환 및 추출을 눌러야 읽기 시작합니다(서버판과 같은 규칙). |
| 도면 엔진 | `tunnel-conv` 파이썬 코드를 그대로 씁니다(파이썬 3.13 embeddable · 서버판과 같은 패키지 판 · LibreDWG 0.15 `dwg2dxf.exe` · Rust `tunnel_core.pyd`). 시작 파일은 `desktop_engine.py`. Windows 에서는 자식 프로세스를 spawn 으로 띄웁니다. |
| 데이터 위치 | `%LOCALAPPDATA%\io.github.angelcom11.tunnel.desktop\` (`tunnel.db`, `engine\`, `engine.log`) |
| 없는 것 | 로그인·관리자·현장 고르기, 🔗 굴착관리 연동, 서버 그래픽 카드 렌더링, 정밀 지형(GDAL 필요). 지도·지적도·공공 DEM 은 인터넷이 있으면 됩니다. |

## 속도 (리눅스 같은 조건 시험 · 실제 현장 도면 5장 + 측량 2개)

| 단계 | 처음 판 (f98e0cf) | 지금 | 무엇을 바꿨나 |
|---|---|---|---|
| 추출(합치기) | 73.7초 | **0.5초** | `alignpy.plan_at`·`align.js planAt` 이 측점마다 선형 요소를 처음부터 훑던 것을 이분 탐색으로 (점 1.8만 개 선형에서 n² → n log n, 결과 바이트 동일). 웹판도 같이 빨라짐 |
| 도면마다 처리 프로세스 | 파이썬 새로 켜고 모듈 읽기(Windows 1~2초 어림) | 🔥 미리 띄워 둔 프로세스에 바로 넘김 | `jobs.py` spawn 일 때 쉬는 동안 1개 · 차례가 있으면 일꾼 수만큼 미리 (끝나면 메모리는 그대로 돌려줌) |
| 켜기 | .py 를 처음마다 컴파일 | .pyc 를 설치 파일에 넣음 | `build-win.sh` ⑤ |

## 만들기

```bash
# 빌드 컨테이너(rust + cargo-xwin + nsis + node + python3) 안에서
bash apps/desktop/build-win.sh
# → target/x86_64-pc-windows-msvc/release/bundle/nsis/터널관리 PC_1.0.0_x64-setup.exe (약 51MB)
```

Windows 컴퓨터(또는 GitHub Actions windows-latest)의 Git Bash 에서도 같은 명령으로 그대로 빌드합니다(교차 빌드 도구 없이). `v*` 태그를 올리면 CI(`apps.yml` desktop)가 실제 Windows 에서 빌드 → `tests/desktop_e2e.py` 끝까지 시험 → 릴리스에 `tunnel-pc-X.Y.Z-windows-x64-setup.exe` 로 붙입니다.

창 없는 시험판: `cargo build --release --no-default-features` → `tunnel-desktop --headless --www public --engine <engine> --data <dir>` (첫 줄에 `READY http://127.0.0.1:<port>/tunnel`).

## 보안
- 127.0.0.1 에만 열고, Host 머리글이 그 주소가 아니면 거절합니다(DNS 리바인딩 막기).
- 바꾸는 요청(POST·PUT·DELETE)은 `X-Requested-With: fetch` 가 있어야 합니다(다른 웹사이트가 몰래 부르는 것 막기).
