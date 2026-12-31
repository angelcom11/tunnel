# 🧩 터널관리 모듈 지도 — 어디를 고치면 무엇이 바뀌나

## 🔁 웹판과 💻 PC(Windows 자체실행)판은 한 소스

```
 같은 파일 (한 번 고치면 두 판 모두)
   화면        public/  (tunnel.html · static/tunnel/*.js · tunnel.css)
   도면 엔진   tunnel-conv/*.py  +  Rust 가속 tunnel-conv/rust/tunnel_core
        │
        ├─ 🌐 웹판  : server.js (로그인·현장·MySQL)  → Docker 이미지 tunnel · tunnel-conv · tunnel-render
        └─ 💻 PC 판 : apps/desktop Rust 뼈대 (주소·SQLite·폴더 연결) → 설치 파일 (내장 파이썬 + LibreDWG + 같은 화면)
```

| 고칠 것 | 고칠 곳 | 웹 | PC |
|---|---|---|---|
| 화면 기능·모양 | `public/static/tunnel/<모듈>.js` · `tunnel.css` | ✅ 배포하면 바로 | ✅ 다음 PC 빌드에 들어감 |
| 도면 읽기 규칙 | `tunnel-conv/dx_*.py` 등 (`EXTRACT_VER`) | ✅ | ✅ |
| 로그인·현장·권한 | `server.js` | ✅ | — (PC 는 로그인 없음) |
| PC 만의 것 (폴더 연결·자체 DB·창) | `apps/desktop/src-tauri/src/core/*` · 화면 쪽 `desktop.js` | — | ✅ |
| 두 판이 같은 규칙을 따로 가진 곳 | 아래 '🔁 같은 규칙을 두 벌로 둔 곳' 표 | 둘 다 고침 | 둘 다 고침 |
| 버전 번호 | `python3 scripts/version.py X.Y.Z` (17곳 한 번에) | ✅ | ✅ |

**배포도 한 번에**: `vX.Y.Z` 태그를 올리면 `docker.yml`(웹 이미지 3개)과 `apps.yml`(Windows·Android 껍데기 앱 + 💻 PC 설치 파일 — 실제 Windows 에서 끝까지 시험한 뒤)이 같이 돌고, `apps.yml` release 가 설치 파일을 그 릴리스에 붙입니다. PC 판은 켤 때 새 릴리스가 있으면 알려 줍니다.
점검: `python3 tests/test_repo.py`(버전 번호·이 문서의 목록이 최신인지 — 새 모듈은 파일 첫 줄 주석을 쓰면 목록에 자동으로 들어감) · `python3 tunnel-conv/tests/test_dx.py` · `tests/desktop_e2e.py`.

## 뼈대

뼈대는 세 파일(PC 판은 Rust 뼈대 하나 더)입니다. 나머지 기능은 모두 따로 된 모듈 파일이라 그 파일만 고치면 됩니다.

| 뼈대 | 하는 일 |
|---|---|
| `server.js` | 로그인·현장·권한, 도면 서비스(`/api/tunnel`)·렌더 서비스(`/api/render`)로 넘기기 |
| `tunnel-conv/server.py` | 도면 서비스 요청 받기(H 클래스)·파일 저장·처리 차례·모델 합치기 호출 |
| `public/static/tunnel/app.js` | 3D 장면·계산(build)·자료 불러오기·카드 그리기 연결 |
| `apps/desktop/src-tauri/src/core/mod.rs` | 💻 PC 판: 도면 엔진 띄우기 · 자체 DB · 127.0.0.1 주소(server.js 대신) |

## 화면 모듈 (`public/static/tunnel/`)

| 파일 | 기능 | 연결 방식 |
|---|---|---|
| `align.js` · `geo.js` · `survey.js` | 선형 계산 · 좌표 변환 · 측량좌표 검산 | import (순수 함수) |
| `junction.js` · `station.js` · `auxstd.js` | 접속부 · 정거장 · 부속 표준도 | import |
| `export3d.js` | 3D·지도 파일 내보내기 | import |
| `progress.js` | 진행률 창 | `createProgress()` |
| `panels.js` | 🪟 도구막 창 — ⚙️ 보기 설정 · 📐 좌표 및 선형(탭·CSV·인쇄) · 🏗️ 구조물(탭) · 🧱 지보패턴 연장 | `PN.mount` |
| `desktop.js` | 💻 PC 자체실행판 — 로그인·현장 숨김 · 🔗 폴더 연결 창 (서버판에서는 꺼짐) | `DK.mark` · `DK.mount` |
| `dragwin.js` | 🖐 모든 창(dialog) 머리를 끌어 옮기기 | `DW.mount` |
| `tbar.js` | ⠿ 보기 도구막 묶음 끌어 옮기기(순서 저장) | `TB.mount` |
| `rgpu.js` | 그리기 장치(기기 GPU·서버 GPU) | `RG.mount` |
| `unrec.js` | 🚫 인식불가도면 | `UR.mount` |
| `sdraw.js` | 🏗️ 구조물 도면 카드·원본 그림 보기·내려받기 | `SDW.mountCard` |
| `printview.js` | 🖨️ 보기 화면 그대로 인쇄 | `PRT.mount(MODC)` |
| `iconpick.js` | 🎨 아이콘 고르기 | `ICO.mount(MODC)` |
| `qty.js` | 📊 구간별 지보 수량 | `QTY.mount(MODC)` |
| `gendraw.js` | 📄 터널 일반도(장마다 평면·종단·자료) | `GDR.mount(MODC)` |
| `xlimport.js` | ⑤ 선형 추가(올린 도면·문서에서 가져오기) | `XLI.mount(MODC)` |
| `edit/` | ✏️ 편집 (기능은 `edit/plugins.js` 목록) | 플러그인 |

`MODC`(app.js 맨 끝)는 모듈에 넘기는 도구 묶음입니다. 상태 값(`M`·`DRW`·`PROJ`…)은 getter/setter라 모듈은 늘 최신 값을 읽습니다.
새 화면 기능은 `export function mount(C) { … }` 모양의 파일을 만들고 app.js 끝에 `X.mount(MODC)` 한 줄을 더하면 됩니다.

## 도면 서비스 모듈 (`tunnel-conv/`)

| 파일 | 기능 |
|---|---|
| `extract.py` | 도면 한 장 분석 순서(각 dx_* 를 부름) |
| `dx_kinds.py` | 도면 종류 판별·인식불가 이유 |
| `dx_plan.py` · `dx_profile.py` · `dx_pattern.py` · `dx_section.py` | 평면 · 종단 · 지보패턴 · 표준단면 |
| `structs.py` · `dx_station.py` · `dx_junction.py` · `dx_auxstd.py` | 구조물 · 정거장 · 접속부 · 부속 표준도 |
| `dx_sdraw.py` | 🏗️ 구조물 도면·일반도(중심선형 없이) |
| `dx_land.py` · `cpts.py` · `dem.py` | 용지·지적 · 측량좌표 · 정밀 지형 |
| `dx_merge.py` | 여러 도면 합치기 → model |
| `dx_base.py` · `dx_flat.py` · `dx_cache.py` | 공통 도구 · 블록 빠르게 풀기 · 읽은 도면 보관 |
| `routes_sdraw.py` | 🏗️ 구조물 도면 주소(/sdraw · /sdsvg) + 한가할 때 미리 그리기 |
| `sd_render.py` | 원래 도면 그대로 그림(SVG·PNG) — 따로 된 프로세스로 실행 |
| `jobs.py` | 처리 차례·일꾼 |
| `cad_convert.py` | DWG → DXF |
| `mesh_build.py` · `geo_crs.py` · `sec_geom.py` | 3D 파일 · 좌표계 · 단면 기하 |
| `tmf.py` · `tpf.py` · `docs.py` | 측량 파일 · 문서에서 선형 읽기 |

새 주소(API)는 `routes_*.py`에 `GET_<이름>(self, sid, me, m, q)` 함수와 `attach(H, srv)`를 만들고 server.py 끝에서 붙입니다(`routes_sdraw.py` 참고).

<!-- modules:start (scripts/modules.py 가 만듦 — 손으로 고치지 말 것) -->

## 📋 전체 모듈 목록 (자동)

같은 파일이 두 판에 그대로 들어갑니다 — 화면(`public/`)과 도면 엔진(`tunnel-conv/`)은 PC 설치 파일을 만들 때(`apps/desktop/build-win.sh`) 그대로 복사되므로 **웹판을 고치면 다음 PC 빌드에 같이 들어갑니다.**

| 표시 | 뜻 |
|---|---|
| ✅ | 그 판에서 씀 |
| — | 그 판에는 없음 |
| ⚠️ | 쓰지만 일부 기능이 없음 |

### 🖥️ 화면 모듈 — `public/static/tunnel/` (웹·PC 같은 파일)

| 모듈 | 하는 일 | 웹 | PC | 부르는 곳 |
|---|---|---|---|---|
| `align.js` | 선형 계산 (평면 IP·좌표표, 종단 VIP·종단곡선, DXF 읽기). 의존성 없음. | ✅ | ✅ | app.js |
| `app.js` | 🚇 터널관리 — 화면 본체 (tunnel.html 에서 불러옴) | ✅ | ✅ | public/tunnel.html |
| `auxstd.js` | 🧱 부속 구조물 표준도 — 도면(tunnel-conv dx_auxstd)에서 읽은 횡갱·수직구·부대터널·정거장 환기구·방향전환소 단면과 지보패턴 | ✅ | ✅ | app.js · station.js |
| `closebox.js` | 🪟 PC 판 닫기 창 — 창의 ✕ 를 누르면 Rust 뼈대가 window.TunnelDesk.askClose() 를 부름 | ✅ | ✅ | desktop.js |
| `desktop.js` | 💻 터널관리 PC(자체실행판) — /api/me 의 desktop 이 있으면 켜짐 (서버판에서는 아무것도 안 함) | — (켜지지 않음) | ✅ 로그인·현장 숨김 · 🔗 폴더 연결 | app.js |
| `dragwin.js` | 🖐 창 끌어 옮기기 — 모든 <dialog> 의 머리(제목 줄)를 마우스·손가락으로 잡고 끌면 창이 따라 움직임 | ✅ | ✅ | app.js |
| `edit/capture.js` | ✏️ 편집 — 보기 화면 뜨기(capture) | ✅ | ✅ | edit/index.js |
| `edit/core.js` | ✏️ 편집 — 바탕(core) | ✅ | ✅ | edit/index.js · edit/tools/draw.js |
| `edit/export/files.js` | ✏️ 편집 저장 — DXF(도면 파일) · PDF · PNG | ✅ | ✅ | edit/plugins.js |
| `edit/index.js` | ✏️ 편집 들머리 — app.js는 이것만 부름: openEditor(ctx) | ✅ | ✅ | app.js |
| `edit/plugins.js` | ✏️ 편집 기능 목록 — 여기에 모듈 경로를 넣고 빼면 기능이 붙고 빠짐. | ✅ | ✅ | edit/index.js |
| `edit/tools/draw.js` | ✏️ 편집 도구 — 이동·자르기·그리기(선·사각형·원·화살표·자유선·글자) | ✅ | ✅ | edit/plugins.js |
| `edit/tools/erase.js` | ✏️ 편집 도구 — 지우기 | ✅ | ✅ | edit/export/files.js · edit/plugins.js |
| `edit/tools/measure.js` | ✏️ 편집 도구 — 거리 재기 (잴 때마다 레이어 하나: 📏 거리 1, 📏 거리 2 … — 레이어마다 보이기·지우기 따로) | ✅ | ✅ | edit/plugins.js |
| `export3d.js` | 🧊 3D·지도 파일 내보내기 — 도면 서비스 /export (Trimesh 메시 · pyproj 좌표계) | ✅ | ✅ | app.js |
| `frame.js` | 🖼️ 인쇄 도곽 — 모든 🖨️ 인쇄가 이 모듈을 거침: 도곽 고르기 창(미리 보기 = 실제 인쇄 그대로) → 인쇄 | ✅ | ✅ | app.js · edit/export/files.js · gendraw.js · printview.js |
| `gendraw.js` | 📄 터널 일반도: 시점~종점을 분할 간격으로 나눠 장마다 평면·종단·종단 자료·주요 구조물·터널 표준단면 | ✅ | ✅ | app.js |
| `geo.js` | 좌표 변환(GRS80 TM ↔ 경위도)과 웹 지도 조각 번호. 의존성 없는 순수 함수 (pyproj와 1mm 안 일치) | ✅ | ✅ | app.js |
| `iconpick.js` | 🎨 터널관리 아이콘 고르기 (서버에 저장 — 전체 관리자만 바꿈, 모든 사용자에게 같은 아이콘) | ✅ 전체 관리자만 바꿈 | ✅ 누구나 (자체 DB) | app.js |
| `junction.js` | 🔗 접속부(수직구·작업구·연직갱 ↔ 횡갱 ↔ 본선) — 도면(tunnel-conv dx_junction)에서 읽은 평면 경로를 세계 좌표로 | ✅ | ✅ | app.js |
| `listfit.js` | 📋 목록 높이 맞추기 — 메인 화면 📁 도면 파일 · 📏 측량데이터 목록을 '항목 n개'가 보이는 높이로 (나머지는 목록 안 스크롤) | ✅ | ✅ | app.js |
| `msgbox.js` | ⚠️ 메인 화면 알림(#msg) 줄이기 — 오류·경고 줄(⚠️·❌)이 있으면 '⚠️ 오류 메시지를 확인하세요 (n건)' 한 줄로 바꾸고, 누르면 창에서 모두 봄 | ✅ | ✅ | app.js |
| `panels.js` | 🪟 도구막 창들 — ⚙️ 보기 설정 · 📐 좌표 및 선형(탭·CSV·인쇄) · 🏗️ 구조물(탭) · 🧱 지보패턴 연장 | ✅ | ✅ | app.js |
| `printview.js` | 🖨️ 보기 화면 그대로 인쇄 | ✅ | ✅ | app.js |
| `progress.js` | ⏳ 진행률 창 — 도면 불러오기(올리기)와 ⚙️ 변환 및 추출 진행 상황 | ✅ 올리기 진행 | ✅ 폴더에서 불러온 뒤 변환 진행 | app.js |
| `qty.js` | 📊 구간별 지보 수량 | ✅ | ✅ | app.js |
| `resume.js` | ⏮️ 마지막 작업 자리에서 시작 — 현장·프로젝트마다 마지막 보기(3D·평면·종단·가까이) · 구간(vFrom~vTo) · 카메라 자리를 적어 두고, | ✅ | ✅ | app.js |
| `rgpu.js` | 🖥️ 그리기 장치 고르기 — 이 기기 그래픽 카드(고성능·절전) 또는 서버 그래픽 카드(tunnel-render, NVIDIA) | ✅ | ✅ 이 기기 GPU 만 (서버 GPU 없음) | app.js |
| `sdraw.js` | 🏗️ 구조물 도면 — 중심선형 없이 읽은 일반도·구조도 (tunnel-conv dx_sdraw) | ✅ | ✅ | app.js |
| `shaftsv.js` | 🏗️ 측량데이터 수직구(TPF 종류 2) — 목록 글자 · 적용 켜고 끄기 · 도면 수직구에 맞춰 3D·정보창에 적용 | ✅ | ✅ | app.js |
| `station.js` | 🚉 정거장 — 도면(tunnel-conv dx_station)에서 읽은 터널 정거장·층·수직구(외부 구조물)·상부·연결통로를 3D와 구조물 일반도로 | ✅ | ✅ | app.js |
| `survey.js` | 현장측량좌표(기준점) 읽기와 트래버스 검산. 의존성 없음. | ✅ | ✅ | app.js |
| `tbar.js` | 🧩 보기 도구막 묶음 옮기기 — 메뉴를 묶음(.tgrp)으로 나누고, ⠿ 손잡이를 끌어 순서를 바꿈 (마우스·터치 모두) | ✅ | ✅ | app.js |
| `toast.js` | 🔔 알림 — 화면 아래 가운데에 잠깐 떴다 사라지는 글 (창을 막는 alert 대신) | ✅ | ✅ | app.js · frame.js · gendraw.js · iconpick.js · printview.js · unrec.js · xlimport.js |
| `unrec.js` | 🚫 인식불가도면 — 불러온 도면 중 3D·표에 쓰는 값을 하나도 못 읽은 도면(완료인데 종류 없음)과 변환·읽기 오류 난 도면만 모아 | ✅ | ✅ | app.js |
| `updcheck.js` | 🔄 켤 때 모듈 업데이트 확인 — 서버의 모듈 목록(modules.json)을 지난번 이 브라우저(또는 PC 창)가 본 목록과 비교 | ✅ | ✅ | app.js |
| `viewprefs.js` | ⚙️ 보기 설정 기억 — 보기 설정 창(#vsDlg)의 체크·막대·고르기를 바꾸면 이 브라우저(PC 판은 이 PC)에 적어 두고, 다음에 열 때 그대로 되살림 | ✅ | ✅ | app.js |
| `xlimport.js` | ⑤ 선형 추가: 올린 도면·문서에서 가져오기 | ✅ | ✅ | app.js |

### 🐍 도면 엔진 — `tunnel-conv/` (웹 Docker · PC 내장 파이썬 같은 파일)

| 모듈 | 하는 일 | 웹 | PC | 부르는 곳 |
|---|---|---|---|---|
| `alignpy.py` | 평면 선형 계산 (align.js buildPlan·planAt 그대로 옮김) + 점 → 측점·이격 투영 | ✅ | ✅ | dx_merge.py · mesh_build.py · server.py · structs.py |
| `cad_convert.py` | 🔁 DWG → DXF 변환기 묶음 (tunnel-conv) — LibreDWG(dwg2dxf) + ODA File Converter | ✅ LibreDWG + ODA | ✅ LibreDWG (ODA 는 깔려 있으면) | server.py |
| `cpts.py` | 📍 현장측량좌표 — DXF(DWG는 서버가 DXF로 바꿈)에서 기준점 뽑기 | ✅ | ✅ | server.py |
| `dem.py` | ⛰️ 정밀 지형(수치표고) 만들기 — 올린 파일(압축 포함)이나 브이월드 DEM API → 선형 둘레 격자(Float32, 북→남 줄, 동쪽 x) | ✅ | ⚠️ 브이월드 DEM 만 (GDAL 없음 → 래스터 파일 변환 안 됨) | server.py |
| `desktop_engine.py` | 💻 터널관리 PC(자체실행판) 도면 엔진 시작 — Rust 껍데기(apps/desktop)가 띄움 | — | ✅ 엔진 시작 (spawn · 부모 감시) | core/engine.rs (PC 판이 python 으로 띄움) |
| `docs.py` | 문서 파일(엑셀·CSV·PDF·HWP·HWPX)에서 선형 제원 읽기. | ✅ | ✅ | extract.py · server.py |
| `dx_auxstd.py` | 🧱 부속 구조물 표준도 읽기 — 횡갱 · 수직구(작업구·연직갱) · 터널정거장 부대터널 · 정거장 환기구 · 경사갱 방향전환소 | ✅ | ✅ | dx_merge.py · extract.py |
| `dx_base.py` | 공통 도구 — 측점 글자·숫자·글자 모으기·선 점·광선 단면·장 제목·패턴 이름 | ✅ | ✅ | dx_auxstd.py · dx_junction.py · dx_kinds.py · dx_land.py · dx_merge.py · dx_pattern.py · dx_plan.py · dx_profile.py · dx_section.py · extract.py · structs.py |
| `dx_cache.py` | ⚡ 읽은 도면 보관 (tunnel-conv) — ezdxf 읽기(순수 파이썬)가 큰 DXF에서 처리 시간의 대부분(351MB 45초). | ✅ | ✅ | sd_render.py · server.py |
| `dx_fast.py` | ⚡ 빠른 DXF 읽기 — ezdxf.readfile 과 결과가 같고, 글자 읽기·분해만 Rust(tunnel_core)로. | ✅ | ✅ | dx_frame.py · sd_render.py · server.py |
| `dx_flat.py` | ⚡ 블록(INSERT) 빠르게 풀기 — ezdxf virtual_entities() 는 개체마다 깊은 복사(deepcopy)를 해서 | ✅ | ✅ | dx_station.py |
| `dx_frame.py` | 🖼️ 인쇄 도곽 — 현장 도면에서 도곽(도면 테두리 + 표제란)을 찾아 인쇄용 그림(SVG)과 '내용이 들어갈 자리'를 만듦 | ✅ | ✅ | routes_frame.py |
| `dx_junction.py` | 🔗 접속부(수직구·작업구·환기구 ↔ 횡갱 ↔ 본선) 일반도 읽기 — 도면 근거만 | ✅ | ✅ | dx_station.py · extract.py |
| `dx_kinds.py` | 도면 종류 판별 — 레이어·글자 규칙(classify) + 파일 이름 종류표(무엇을 읽어야 하는 도면인지) | ✅ | ✅ | dx_merge.py · extract.py · server.py |
| `dx_land.py` | 용지도·지적 편입 필지 | ✅ | ✅ | extract.py |
| `dx_merge.py` | 여러 도면 합치기 — 본선·갈래, 평면·종단·지보패턴·부속·표준단면·용지·파정 | ✅ | ✅ | extract.py |
| `dx_pattern.py` | 지보패턴개요도 — 지보패턴·적용단면·발파 띠, 부속(작업구·환기구), 공구·도엽, 암반분류표 | ✅ | ✅ | extract.py |
| `dx_plan.py` | 평면 선형 — 선형중심선·IP 제원·완화곡선·bulge 평면·다른 선형(상·하선)·선 후보 | ✅ | ✅ | extract.py |
| `dx_profile.py` | 종단 선형 — 계획고/지반고 레이어·종단 표(줄 머리)·범례표·수직 그리드 | ✅ | ✅ | dx_kinds.py · extract.py |
| `dx_sdraw.py` | 🏗️ 구조물 도면·일반도 (중심선형 없이도 읽음) | ✅ | ✅ | dx_merge.py · extract.py |
| `dx_section.py` | 표준단면도(굴착선·내공·배수관·부속)·표준지보패턴표·패턴별 단면·작업구 일반도 | ✅ | ✅ | dx_auxstd.py · extract.py |
| `dx_station.py` | 🚉 정거장 도면 읽기 — 터널 정거장(대공동·층) · 외부 정거장 구조물(수직구·개착 구간) · 상부(지표 위) · 연결통로 | ✅ | ✅ | dx_auxstd.py · dx_merge.py · dx_sdraw.py · extract.py |
| `extract.py` | 도면(DXF)에서 선형·종단·지보패턴·부속·공구를 뽑는 모듈. | ✅ | ✅ | generic.py · server.py |
| `generic.py` | 다른 설계사·다른 현장 도면을 위한 일반 규칙 (레이어 이름에 덜 기대고 글자·도형 배치로 알아냄). | ✅ | ✅ | dx_base.py |
| `geo_crs.py` | 🌐 좌표계 (pyproj) — 도면 TM 좌표(X = 북, Y = 동) ↔ 경위도(WGS84) | ✅ | ✅ | mesh_build.py |
| `jobs.py` | ⚙️ 도면 처리 차례·일꾼 (tunnel-conv) — server.py 가 씀 | ✅ fork | ✅ spawn + 🔥 미리 띄운 자식 | server.py |
| `mesh_build.py` | 🧊 3D 파일 작성 (Trimesh) — 도면에서 뽑은 선형(평면·종단)·적용단면·지보패턴·표준단면으로 본선 굴착 터널 솔리드를 만들어 내보냄 | ✅ | ✅ | server.py |
| `routes_frame.py` | 🖼️ 인쇄 도곽 주소(라우트) 모듈 — server.py 의 요청 처리기(H)에 붙음 (routes_frame.attach) | ✅ | ✅ | server.py |
| `routes_sdraw.py` | 🏗️ 구조물 도면 주소(라우트) 모듈 — server.py 의 요청 처리기(H)에 붙음 (routes_sdraw.attach) | ✅ nice | ✅ 낮은 우선순위 창 없는 프로세스 | server.py |
| `sd_render.py` | 🖼️ 구조물 도면 원본 그림 — 보기(그림) 범위를 원래 도면 그대로(모든 층·글자·치수·해치, CAD 색) SVG 로 그림 | ✅ | ✅ | dx_frame.py · routes_sdraw.py |
| `sec_geom.py` | 📐 단면 기하 (Shapely) — 앱 3D(app.js stdSheet·offsetShape)와 같은 규칙으로 측점의 굴착 단면을 고르고, 면적·둘레를 잼 | ✅ | ✅ | mesh_build.py |
| `server.py` | 터널관리 도면 서비스 (굴착관리도 server.js 가 로그인·현장 확인 뒤 /api/tunnel/* 로 넘겨 줌) | ✅ 0.0.0.0 (컨테이너 안) | ✅ 127.0.0.1 만 | desktop_engine.py · python server.py (Docker 이미지 tunnel-conv) |
| `structs.py` | 구조물 도면 인식 — 기재갱 · 경사갱 · 연결통로(연결터널·횡갱) · 연직갱 · 수직구(작업구) · 환기구 · 정거장 · 가시설 · 호이스트 · 카리프트 | ✅ | ✅ | dx_merge.py · extract.py |
| `tmf.py` | 터널 단면 측량 파일(.tmf, 머리 'T_V1.x') 읽기 — 측점 한 곳의 단면 측정점들 | ✅ | ✅ | server.py |
| `tpf.py` | 터널 설정 파일(.tpf, 머리 'V1.5') 읽기 — 평면 선형(요소 여러 개) + 종단 + 설계 단면 | ✅ | ✅ | server.py |
| `tpf_shaft.py` | 🏗️ 수직구 측량 설정 파일(.tpf, 머리 'V1.5' · 종류 2) 읽기 — 수직구 중심 좌표 · 지보패턴 구간(EL) · 굴착·내공 원 반지름 | ✅ | ✅ | server.py |

### 🦀 Rust 가속 — `tunnel-conv/rust/tunnel_core/` (웹 .so · PC .pyd 같은 코드)

| 모듈 | 하는 일 | 웹 | PC | 부르는 곳 |
|---|---|---|---|---|
| `lib.rs` | 느린 부분만 Rust 로 (tunnel-conv 가 `import tunnel_core` 로 부름) | ✅ | ✅ | dx_fast.py (import tunnel_core) |

### 🌐 웹 서버 전용 — Node

| 모듈 | 하는 일 | 웹 | PC | 부르는 곳 |
|---|---|---|---|---|
| `db.js` | 🚇 터널관리 — MySQL 연결 풀 + 스키마 (굴착관리도와 다른 DB: 기본 gtx_tunnel) | ✅ MySQL | — (자체 DB = core/db.rs SQLite) | exc.js · server.js |
| `exc.js` | 🔗 굴착관리 연동 — 굴착관리도(다른 프로그램·다른 DB)의 읽기 전용 창구에서 방향·누계 굴진만 가져와 이 DB(exc_link)에 저장. | ✅ | — (굴착관리 연동 없음) | server.js |
| `server.js` | 🚇 터널관리 웹 서비스 — Express + MySQL (굴착관리도와 따로 도는 독립 프로그램, DB·설정·계정 따로) | ✅ | — (Rust 뼈대 core/api 가 대신) | node server.js (웹 Docker 이미지 tunnel) |

### 🌐 웹 서버 전용 — 그리기 장치

| 모듈 | 하는 일 | 웹 | PC | 부르는 곳 |
|---|---|---|---|---|
| `tunnel-render/render.js` | 🖥️ 터널관리 서버 그래픽 카드 렌더링 (tunnel-render) | ✅ | — (서버 GPU 없음) | node render.js (Docker 이미지 tunnel-render) |

### 💻 PC 전용 — Rust 뼈대 `apps/desktop/src-tauri/src/`

| 모듈 | 하는 일 | 웹 | PC | 부르는 곳 |
|---|---|---|---|---|
| `core/api/folders.rs` | 🔗 폴더 연결 주소 (/api/desktop/*) — 실제 읽기는 core/sync.rs | — | ✅ | core/api/mod.rs |
| `core/api/icons.rs` | 🎨 아이콘 세트 (public/static/tunnel/icons/sets.json · 고른 것은 자체 DB settings) | — | ✅ | core/api/mod.rs |
| `core/api/mod.rs` | 🌐 PC 안 주소(127.0.0.1) · 주소 묶음 = api/{proxy 도면 엔진 · tiles 지도·지적도 · icons 아이콘 · folders 폴더 연결}.rs — 서버판 server.js 가 하던 일 중 터널관리 화면에 필요한 것만, 로그인·현장 없이 | — | ✅ | core/mod.rs |
| `core/api/proxy.rs` | 도면 엔진으로 넘기기 — 서버판 server.js 의 /api/tunnel 프록시와 같은 규칙 (머리글·캐시·조각 없는 본문) | — | ✅ | core/api/mod.rs |
| `core/api/tiles.rs` | 지도 조각(카카오) · 🧾 지적도(브이월드 WMS) · 지적도 인증키 — 서버판 server.js 의 /api/tile·/api/tunnel-mapkeys 와 같은 규칙 | — | ✅ | core/api/mod.rs |
| `core/db.rs` | 💾 자체 DB — SQLite 한 파일(설치 없음 · 프로그램 안에 들어 있음) · WAL 로 읽기·쓰기가 서로 막지 않음 | — | ✅ | core/mod.rs |
| `core/engine.rs` | 🐍 도면 엔진(파이썬 tunnel-conv) 띄우기 — 프로그램 안에 든 파이썬(engine/python)으로 127.0.0.1 빈 포트에 엶 | — | ✅ | core/mod.rs |
| `core/mod.rs` | 💻 터널관리 PC 뼈대 — 도면 엔진 띄우기 → 자체 DB 열기 → 127.0.0.1 빈 포트에 화면·API 열기 | — | ✅ | lib.rs |
| `core/sync.rs` | 🔗 폴더 연결 — 연결한 폴더(하위 폴더 포함)의 도면·문서·측량 파일을 도면 엔진에 불러옴 | — | ✅ | core/mod.rs |
| `core/update.rs` | 🔄 모듈 업데이트 (PC 판) — 켤 때 GitHub 의 모듈 목록(public/static/tunnel/modules.json)과 이 PC 의 화면(www)·도면 엔진(engine/conv) 파일을 비교해 | — | ✅ | core/mod.rs |
| `lib.rs` | 💻 터널관리 PC (자체실행판) — Rust 뼈대 + 프로그램 안 파이썬 도면 엔진 + 서버판과 같은 화면 | — | ✅ | main.rs |
| `main.rs` | 💻 터널관리 PC — 그냥 켜면 창(켤 때 🔄 모듈 업데이트 확인) · `--headless --www DIR --engine DIR --data DIR [--port N]` 이면 창 없이 주소만 (시험·CI, TUNNEL_UPDATE_URL 을 주면 업데이트도 시험) | — | ✅ | tunnel-desktop.exe (설치 파일 · CI --headless) |

### 🔁 같은 규칙을 두 벌로 둔 곳 (서버판 Node ↔ PC 판 Rust) — 한쪽을 바꾸면 다른 쪽도 고칠 것

| 주소·규칙 | 웹 (Node) | PC (Rust) | 맞춰야 하는 것 |
|---|---|---|---|
| `/api/tunnel/*` → 도면 엔진 | `server.js` 128행 프록시 | `api/proxy.rs` | 머리글(x-site-id·x-user-*·x-project) · ETag/304 · 그림 캐시 · 브이월드 키 머리글 |
| `/api/tile/kakao/*` | `server.js` kakao | `api/tiles.rs` kakao | 레이어·숫자 검사 · Referer |
| `/api/tile/cadastral` · `/api/tunnel-mapkeys` | `server.js` vwFetch·mapkeys | `api/tiles.rs` | CRS 목록 · 범위 6km · 축 순서(en/ne) 자동 |
| `/api/tunnel-icon` · `/tunnel/icon/*` | `server.js` ticon | `api/icons.rs` | sets.json · 5파일 화이트리스트 |
| `/api/me` | `server.js` (로그인 사용자·현장) | `api/mod.rs` me (`desktop` 표시) | 화면이 `ME.desktop` 으로 PC 판을 앎 |
| X-Requested-With: fetch | `server.js` 74행 | `api/mod.rs` guard | 바꾸는 요청 막기 (+ PC 는 Host 검사) |

시험: 웹 = `tests/`·브라우저 QA, PC = `tests/desktop_e2e.py`(창 없는 판으로 폴더 연결 → 변환 → 추출 → 다시 읽기 → 연결 끊기 · 보안 머리글).

<!-- modules:end -->
