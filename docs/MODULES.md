# 🧩 터널관리 모듈 지도 — 어디를 고치면 무엇이 바뀌나

뼈대는 세 파일입니다. 나머지 기능은 모두 따로 된 모듈 파일이라 그 파일만 고치면 됩니다.

| 뼈대 | 하는 일 |
|---|---|
| `server.js` | 로그인·현장·권한, 도면 서비스(`/api/tunnel`)·렌더 서비스(`/api/render`)로 넘기기 |
| `tunnel-conv/server.py` | 도면 서비스 요청 받기(H 클래스)·파일 저장·처리 차례·모델 합치기 호출 |
| `public/static/tunnel/app.js` | 3D 장면·계산(build)·자료 불러오기·카드 그리기 연결 |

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
