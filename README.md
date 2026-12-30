# 🚇 tunnel — 터널관리

선형평면도·선형개요도·종단면도·지보패턴개요도·작업구 일반도 같은 **도면(DWG·DXF)을 올리면 좌표를 추출해 선형을 그리고 3D 터널로 보여 주는** 웹 프로그램입니다. 현장마다 따로 관리하고, 한 현장에 프로젝트를 여러 개 둘 수 있습니다.

**굴착관리도(`angelcom11/exec`)와 따로 도는 프로그램**입니다 — DB·설정·계정이 모두 따로이고, 굴착관리도에서는 **🔗 굴착관리 연동** 탭으로 방향·누계 굴진만 읽어 옵니다.

만든이 : 박순환

## 문서

| 문서 | 내용 |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 전체 설명서 — 원칙(정확도), 구성, 도면 처리 길, 속도 측정, Rust 모듈, 시험, 배포 |
| [docs/MODULES.md](docs/MODULES.md) | 모듈 지도 — 어느 파일을 고치면 무엇이 바뀌는지 |
| [docs/APPS.md](docs/APPS.md) | 웹 · Windows · Android · iOS 앱 |
| [docs/DESKTOP.md](docs/DESKTOP.md) | 💻 터널관리 PC (자체실행판 · 로그인 없음 · 자체 DB · 폴더 연결 · Rust 뼈대) |

## 주요 기능

| 기능 | 내용 |
|---|---|
| 🚇 터널관리 (`/tunnel`) | 도면(DWG·DXF)을 올리면 DWG는 서버에서 DXF로 자동 변환(진행률 표시)하고 평면선형·종단·지보패턴·부속·표준단면을 추출 → 3D·평면·종단 보기, 지보 수량, 측량(TMF·TPF), 인쇄 |
| 🔗 굴착관리 연동 (탭) | 굴착관리도의 **읽기 전용 창구**(전용 키)에서 이 현장의 방향·누계 굴진(상반·하반)만 30분마다 가져와 이 DB(`exc_link`)에 저장 → 터널의 굴착 완료(주황) 구간으로 그림. 금액·작업내용·사용자는 가져오지 않음. 굴착관리도가 꺼져 있어도 마지막 값으로 그림 |
| 🛰️ 지도·지적도·지형 | 구글·브이월드·네이버·카카오·국토정보플랫폼 항공사진, 연속지적도(브이월드 키), 3D 지형 높이(공개 DEM + 정밀 수치표고 올리기). 지도·지적도는 지표면(GL) 높이에 깜 |
| ⚙️ 관리 (`/admin`) | 공사명·현장·사용자, 🩺 서비스 상태(앱·DB·도면 서비스·굴착관리 연동·자동 백업), 🔗 굴착관리 연동 주소·키, 🔔 텔레그램, 작업 이력 |
| 👷 직원 등록 | 로그인 화면에서 등록 → 관리자 승인 |

## 굴착관리도와 연동하기

1. **굴착관리도** 관리자 화면 → **🔗 터널관리 연동 키** → 🔑 새 키 만들기 (키는 한 번만 보임)
2. **터널관리** ⚙️ 관리 → **🔗 굴착관리 연동**에 굴착관리도 주소(예: `https://exec.example.com`)와 키 → 💾 저장·연결 시험
3. 터널관리 화면 **🔗 굴착관리 연동** 탭에서 현장마다 굴착관리도 현장을 골라 🔗 연결, 방향마다 터널 시작 STA·진행 방향을 저장

굴착관리도 쪽 창구: `GET /api/ext/tunnel/progress` (`Authorization: Bearer <키>`) → `{ sites: [{ code, name, dirs: [{ k, title, name, staStart: {u, l}, lenU, lenL, last }] }] }`. 굴착관리도 DB에는 키의 SHA-256만 저장됩니다.

## 설치 (Docker Compose)

```bash
git clone https://github.com/angelcom11/tunnel.git && cd tunnel
./install.sh            # .env 를 무작위 비밀번호로 만들고 앱 + 도면 서비스 + MySQL 실행
curl http://localhost:8097/healthz
```

| 파일 | 용도 |
|---|---|
| `compose.yaml` | 앱(`tunnel-app`) + 도면 서비스(`tunnel-conv`, LibreDWG·ezdxf) + MySQL 8.4 (볼륨 `tunnel_db-data`, 올린 도면 `tunnel_tunnel-data`) |
| `.env.example` | 환경 변수 견본 (`APP_PORT`=8097, DB, `SESSION_SECRET`, 관리자, 선택 `EXC_URL`·`EXC_KEY`·`VWORLD_KEY`) |
| `install.sh` | 설치 스크립트 |

## 구조

```
server.js       Express 서버 (인증·관리·도면 서비스 중계·지도 조각 중계·페이지)
exc.js          🔗 굴착관리 연동 (가져오기·저장·API)
db.js           MySQL 연결 풀, 테이블 생성 (gtx_tunnel: projects · sites · users · audit_log · app_settings · exc_link · sessions)
tunnel-conv/    도면 서비스 (Python, HTTP :8790)
  server.py        차례(큐)·파일·프로젝트·측량·지형 API
  extract.py       도면 한 장 읽기(analyze) — 아래 dx_*.py 를 묶고 옛 이름(extract.xxx)을 그대로 내보냄
  dx_base.py       공통 도구 (측점 글자·숫자·글자 모으기·광선 단면·장 제목·패턴 이름)
  dx_kinds.py      도면 종류 판별 (레이어·글자 규칙 + 파일 이름 종류표 — 참고 도면·못 읽은 이유)
  dx_plan.py       평면 선형 (선형중심선·IP 제원·완화곡선·다른 선형·선 후보)
  dx_profile.py    종단 선형 (계획고·지반고·종단 표·범례표·수직 그리드)
  dx_pattern.py    지보패턴개요도 (지보패턴·적용단면·발파 띠, 부속, 공구·도엽, 암반분류표)
  dx_section.py    표준단면도·표준지보패턴표·패턴별 단면·작업구 일반도 (수직구 SHT·횡갱 PHT 포함)
  cad_convert.py   🔁 DWG→DXF: LibreDWG 먼저 · 실패/옛 판/오류 많음 → ODA File Converter(Xvfb 한 번 띄워 다시 씀)
  sec_geom.py      📐 Shapely 단면: 앱 3D와 같은 단면 고르기 · 면적·숏크리트 면적·둘레
  geo_crs.py       🌐 pyproj 좌표계: TM ↔ 경위도, 한국 범위 확인
  mesh_build.py    🧊 Trimesh 3D 파일: 본선 굴착 솔리드 GLB·STL·OBJ · GeoJSON (/export)
  dx_fast.py       ⚡ 빠른 DXF 읽기 — 글자 읽기만 Rust(rust/tunnel_core), 결과는 ezdxf 와 같음(660장 태그 비교)
  rust/tunnel_core 🦀 Rust 모듈 (PyO3) — Dockerfile 의 rs 단계에서 빌드
  routes_sdraw.py  🏗️ 구조물 도면 주소 · sd_render.py 원본 그림(자식 프로세스)
apps/tauri/       📲 Windows · Android · iOS 앱 껍데기 (Tauri 2) — .github/workflows/apps.yml 로 빌드
  ../tunnel-render/ 🖥️ 서버 그래픽 카드 렌더링: 헤드리스 Chromium(ANGLE→EGL→NVIDIA) 화면을 MJPEG로 · 입력 전달 (compose --profile gpu)
  jobs.py          ⚙️ 처리 차례·일꾼: 우선순위(사용자 > 이어서 > 새 규칙) · 파일마다 자식 프로세스 · 메모리 예산
  dx_cache.py      ⚡ 읽은 도면 보관(pickle + HMAC 서명) — 다시 처리 때 DXF 읽기 건너뜀
  dx_flat.py       ⚡ 블록 풀기(블록마다 한 번 편 점 × 변환 행렬)
  dx_auxstd.py     🧱 부속 구조물 표준도: 횡갱·수직구·부대터널·정거장 환기구·방향전환소 단면(축척 확인)·지보패턴표·치수표
  dx_station.py    🚉 정거장: 터널 정거장 단면·층·종단 EL · 외부 수직구(부지정지고·지보패턴 띠·상부) · 연결통로 평면/단면
  dx_junction.py   🔗 접속부 일반도: 평면 수직구 원→횡갱 벽 가운데 선→본선 중심선 경로(꺾임 포함)·패턴 치수 구간·EL·근거
  dx_land.py       용지도·지적 편입 필지
  dx_merge.py      여러 도면 합치기 (본선·갈래·표준단면·부속·용지·파정)
  structs.py       구조물 (기재갱·연결통로·연직갱·수직구·환기구·정거장 — 측점·방향·길이는 도면 근거만)
  alignpy.py       선형 계산 (앱 align.js 파이썬 이식 — 평면 투영)
  generic.py       다른 현장(다른 설계사) 도면 규칙 — GTX-B 규칙이 못 찾을 때만
  docs.py          제원 문서 (엑셀·CSV·PDF·HWP/HWPX)
  tmf.py · tpf.py  측량 단면(TMF) · 터널 설계(TPF) 파일
  dem.py           ⛰️ 정밀 지형 (압축·GeoTIFF·IMG·ASC·XYZ, 브이월드 DEM API)
  cpts.py          📍 현장측량좌표 DXF·DWG에서 기준점 뽑기
public/
  tunnel.html        터널관리 화면 틀 (🚇 터널관리 · 🔗 굴착관리 연동 탭)
  tunnel-help.html   사용법 (/tunnel/help)
  login.html · admin.html
  static/tunnel/
    rgpu.js          🖥️ 그리기 장치 창(이 기기 고성능·절전 / 서버 그래픽 카드)
    export3d.js      ⬇️ 3D·지도 파일 내보내기 창
    auxstd.js        🧱 부속 구조물 표준도 카드(종류·계열 → 단면 그림·패턴 표)
    station.js       🚉 정거장 3D(대공동·층 슬래브·수직구·상부·연결통로)·구조물 일반도
    junction.js      🔗 접속부(수직구↔횡갱↔본선) 도면 경로 → 세계 좌표·지보패턴 구간
    edit/            ✏️ 편집 모듈 — index.js(들머리) · capture.js(보기 화면 → 레이어 문서) · core.js(편집 창·되돌리기·등록) · plugins.js(기능 목록: 넣고 빼거나 같은 id로 바꿔 끼움) · tools/(그리기·거리 재기·지우기) · export/(DXF·PDF·PNG·인쇄)
    app.js           화면 본체 (3D·평면·종단 보기, 표, 창)
    align.js         평면·종단 선형 계산 (IP·완화곡선·종단곡선·DXF)
    survey.js        📍 현장측량좌표 읽기 · 트래버스 검산
    geo.js           TM 좌표 ↔ 경위도, 지도 조각 번호
    tunnel.css       화면 모양
    icons/ · help/   아이콘 · 사용법 그림
  static/vendor/three  three.js r160 (MIT)
```

## 버전

지금은 정식 버전 **1.0.0**입니다. 그 아래 줄은 굴착관리도 저장소(`angelcom11/exec`)에서 `tunnel-v*` 태그로 올리던 예전 터널관리 기록입니다.

| 버전 | 태그 (예전 저장소) | 내용 |
|---|---|---|
| **1.0.0** | `main` / `v1.0.0` | `ghcr.io/angelcom11/tunnel:1.0.0` (amd64·arm64) + `ghcr.io/angelcom11/tunnel-conv:1.0.0` (amd64) + `ghcr.io/angelcom11/tunnel-render:1.0.0` (amd64, NVIDIA 드라이버 620.73.04) — 독립 프로그램(자체 DB·설정·계정, 🔗 굴착관리 연동 탭) · 🏗️ 구조물 도면(기재갱·경사갱·연결통로·연직갱·정거장… 측점·방향·단면을 도면 근거로) · 🏗️ 중심선형 없이 일반도·구조도 읽기(보기·축척·치수·EL·재료·규격표, 원래 도면 그대로 그림·크게 보기·원본/DXF 받기) · 🚫 인식불가도면(이유·재인식·삭제) · ⏳ 진행률 창 · 🖥️ 그리기 장치(기기 GPU·서버 GPU) · 🔁 DWG→DXF(LibreDWG·ODA) · ⚡ 속도(Rust DXF 읽기 — ezdxf와 660장 태그까지 같음, 원본 그림 자식 프로세스·미리 그리기, 3D 삼각형 50만) · 🧩 모듈 구조(docs/MODULES.md) · 📲 웹 앱 설치·Windows·Android·iOS 앱(apps/tauri) · 📚 설명서(docs/ARCHITECTURE.md) · 🧭 화면 정리(머리줄 한 줄·도구막 묶음 끌어 옮기기·⚙️ 보기 설정 창·📐 좌표 및 선형 창(선형 자료·현장측량좌표·좌표확인·좌표 추출, CSV·인쇄)·🏗️ 구조물 창·🧱 지보패턴 연장 창·🕹️ 네비+줌 ×10) · 🖐 모든 창 끌어 옮기기 · 🔔 알림(toast) · 📋 구조물 도면 표 칸 그대로(합친 칸) · ↔️ 가로·세로 스크롤 없는 메인 화면 · 💻 터널관리 PC(Windows 자체실행판 — 로그인 없음·자체 DB SQLite·🔗 폴더 연결·Rust 뼈대, docs/DESKTOP.md, 릴리스 `tunnel-pc-1.0.0-windows-x64-setup.exe`) · 🔁 웹·PC 한 소스·함께 배포(scripts/version.py · 모듈 목록 자동 scripts/modules.py) · ⚡ 추출(합치기) 이분 탐색·DXF 개체 묶기/나누기 Rust(결과 같음) |
| 터널관리 1.0.4 | `tunnel-v1.0.4` | `ghcr.io/angelcom11/exec:tunnel-1.0.4` (amd64·arm64) + `ghcr.io/angelcom11/exec-tunnel-conv:tunnel-1.0.4` (amd64) — 🔗 굴착관리도 누계 굴진 → 터널 굴착 완료 구간 자동 연동 · 🚧 공구 경계 표시 · 🪨 암반등급 색 · ⛰️ 정밀 지형(수치표고 .asc·.xyz 올리기) · 🚇 상·하선(단선병렬) 터널 그리기 · 📏 지도·지적도 높이 = 지표면(GL) · 🩺 관리자 서비스 상태판(도면 서비스 다시 켜기) · 💾 매일 자동 백업(30일, 다른 서버에도 복사) · ⚡ 화면 압축 전송 · 🔒 보안 머리글·DB 연결 부품 취약점 고침 · 표준단면 기본값(11.34·7.97·0.85) 없앰 — 도면 표준단면도에서 폭·높이·레일면 · 🪨 암반분류표 카드가 안 나오던 것 고침 |
| 터널관리 1.0.3 | `tunnel-v1.0.3` | `ghcr.io/angelcom11/exec:tunnel-1.0.3` (amd64·arm64) + `ghcr.io/angelcom11/exec-tunnel-conv:tunnel-1.0.3` (amd64) — 🛰️ 국토정보플랫폼(국토지리정보원) 고배율 항공사진(2011~2025 연도 선택) · 🧾 연속지적도(필지 경계·지번, 브이월드 인증키 — 전체 관리자가 🔑로 넣음) · ⛰️ 3D 보기 지형 높이(산·골짜기 높낮이와 음영, 평면은 평평) · 📖 사용법 페이지(/tunnel/help, 실제 화면 30장) — 버전 배지를 누르면 열림 |
| 터널관리 1.0.2 | `tunnel-v1.0.2` | `ghcr.io/angelcom11/exec:tunnel-1.0.2` (amd64·arm64) + `ghcr.io/angelcom11/exec-tunnel-conv:tunnel-1.0.2` (amd64) — 🗂️ 프로젝트를 현장별로 여러 개(프로젝트 표에서 골라 열기) · 올리기와 ⚙️ 변환 및 추출을 나눔(시작 전 확인 메시지) · 운영·테스트 도면 서비스가 섞이던 문제 고침 · 📈 종단 보기 밑 종단 자료 표(휴대폰에서도, 표와 보기가 같이 움직임) · 종단 보기 부속·측점 깃발, 🧭 위치·줌 네비, 돌리지 않음 · 🛰️ 지도(구글·브이월드·네이버·카카오, 지적도 도면이 없으면 자동으로 켬) · 🗺️ 평면 보기 굵은 선형 · 🏷️ 평면·3D 라벨을 선 좌우로 지시선과 함께(축소하면 줄고 확대하면 나옴) · 🖨️ 보기 화면 그대로 인쇄(종단은 종단 자료 표까지) · 🗺️ 평면 보기 회전 잠금 · 📥 도면·측량 폴더 ⬇️ 다운받기(여러 개는 ZIP) · 📊 도면·측량 용량 그래프 · 🎨 아이콘 5종(🚇 제목 아이콘 기본, 관리자가 바꿈) · 머리글 한 줄(로그인/로그아웃·화면모드) · 왼쪽 버튼 정리 · 🗂 부속 이름 켜기·끄기 · 표 글자·폭 정리(휴대폰) |
| 터널관리 1.0.1 | `tunnel-v1.0.1` | `ghcr.io/angelcom11/exec:tunnel-1.0.1` (amd64·arm64) + `ghcr.io/angelcom11/exec-tunnel-conv:tunnel-1.0.1` (amd64) — 📁 측량폴더 열기(측량데이터 목록·⬇️ 원본 내려받기·⬆️ 올리기·선택/전체 삭제), 🌙 다크모드 / ☀️ 라이트모드 전환 버튼, 데스크톱·태블릿·휴대폰 화면 폭에 맞춰 크기 자동 조절, 도면 폴더 ⬇️ DXF가 프로젝트 도면에서도 받아지게 |
