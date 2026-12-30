# 🚇 터널관리 — 전체 설명서

만든이 : 박순환 · 판 1.0.2-beta · 모듈별 파일 지도는 [MODULES.md](MODULES.md), 앱 만들기는 [APPS.md](APPS.md)

## 1. 원칙 — 정확도

| 원칙 | 지키는 방법 |
|---|---|
| AI 없음 · 근거만 | 모든 값은 올린 **도면(DWG·DXF)과 측량 자료**에서만 읽습니다. 값이 없으면 `?`로 두고 가정 값은 쓰지 않습니다(쓰면 '근사'라고 밝힘). |
| 다른 현장 도면도 틀리지 않게 | 새 규칙은 근거가 둘 이상일 때만 넣습니다. 규칙이 바뀌면 `EXTRACT_VER`를 올려 모든 도면을 다시 읽습니다. |
| 기기 사이 같은 결과 | 도면 분석은 **서버 한 곳**(tunnel-conv)에서만 합니다. 웹·Windows·Android·iOS 앱은 모두 그 결과를 받아 보여 주므로 기기가 달라도 결과가 같습니다. |
| 속도를 올려도 결과는 그대로 | 속도를 높이는 변경은 이전 판과 **결과가 같을 때만** 넣습니다(660장 비교). Rust 모듈은 ezdxf와 태그 하나하나가 같은지 시험합니다. |

## 2. 구성

```
 브라우저 / 앱(Windows·Android·iOS)
        │  https
        ▼
 tunnel-app  (Node.js server.js) ── MySQL (사용자·현장·설정·감사 기록)
   │ 로그인·권한·현장 · 화면 파일 · 지도 조각 중계
   ├─▶ tunnel-conv  (Python server.py :8790, 밖으로 열지 않음)
   │     DWG→DXF(LibreDWG·ODA) → DXF 읽기(ezdxf + ⚡Rust tunnel_core) → 분석(dx_*.py) → 합치기(model)
   │     일꾼 = 파일마다 자식 프로세스 · 원본 그림 = 낮은 우선순위 자식 프로세스
   └─▶ tunnel-render (선택, 서버 GPU로 3D를 그려 영상으로 보냄)
```

| 서비스 | 언어 | 하는 일 |
|---|---|---|
| tunnel-app | Node.js | 로그인·현장·권한, 화면(`public/`), `/api/tunnel` → tunnel-conv 중계 |
| tunnel-conv | Python + Rust | 도면 변환·분석·합치기, 측량(TMF·TPF)·지형·3D 파일 내보내기 |
| tunnel-render | Node.js + Chromium | 서버 GPU 3D(약한 기기용, 최대 3명) |
| 화면 | JavaScript + three.js | 3D·일반도·표 (기기 GPU 또는 서버 GPU) |

## 3. 도면 한 장이 처리되는 길

| 단계 | 파일 | 내용 |
|---|---|---|
| ① 올리기 | server.js → server.py | 조각으로 받아 현장·프로젝트 폴더에 저장 (`변환 및 추출`을 눌러야 시작) |
| ② 변환 | `cad_convert.py` | DWG → DXF (LibreDWG 먼저, 안 되면 ODA) |
| ③ 읽기 | `dx_fast.py` + `tunnel_core`(Rust) | DXF 글자 → 태그(Rust) → ezdxf 도면. 큰 도면은 `dx_cache`로 다음부터 건너뜀 |
| ④ 종류 판별 | `dx_kinds.py` | 레이어·글자·파일 이름으로 평면·종단·지보패턴·표준단면·구조물 … |
| ⑤ 분석 | `dx_plan` · `dx_profile` · `dx_pattern` · `dx_section` · `structs` · `dx_station` · `dx_junction` · `dx_auxstd` · `dx_sdraw` · `dx_land` | 종류별 값 읽기 (아무것도 못 읽으면 🚫 인식불가 + 이유) |
| ⑥ 합치기 | `dx_merge.py` | 여러 도면을 본선·갈래·구조물로 합쳐 `last.json`(model) + 보고 |
| ⑦ 보기 | `app.js` + 화면 모듈 | 3D·일반도·표·구조물 도면 카드 |

## 4. 속도 (같은 서버 i5-10400에서 잰 값)

| 항목 | 전 | 지금 | 방법 |
|---|---|---|---|
| DXF 글자 읽기 (660장 합계) | 526.7초 | **111.9초 (4.7배)** | Rust `tunnel_core.compile_tags` |
| DXF 읽기 전체 — 5 MB / 16 MB / 150 MB | 0.92 / 3.16 / 25.3초 | **0.47 / 2.22 / 16.3초** | 같음 (나머지는 ezdxf 엔티티 만들기) |
| 큰 도면 다시 읽기 | 12.8초 | 2.8초 | `dx_cache` (pickle + HMAC 서명) |
| 원본 그림 그리는 동안 다른 요청 | 10~20초 | **0.04초** | 자식 프로세스(파이썬 GIL 피함) |
| 구조물 도면 첫 열기 | 25~30초 | 미리 그려 둔 도면은 바로 | 한가할 때 미리 그리기 |
| 선형 모델(1.5 MB) 다시 받기 | 매번 | 바뀔 때만 (304) | ETag |
| 3D 삼각형 / 서버 GPU | 2,656만 / — | 50만 / 59fps | 곧은 구간 단면 솎기 |

## 5. Rust 모듈 (`tunnel-conv/rust/tunnel_core`)

| 항목 | 내용 |
|---|---|
| 맡은 일 | ezdxf의 `ascii_tags_loader` + `tag_compiler`(DXF 글자 → DXFTag·DXFVertex). 프로파일에서 읽기 시간의 가장 큰 덩어리 |
| 호환성 | 규칙을 ezdxf 1.4.5와 한 글자씩 같게 맞췄습니다. 애매한 글자(이상한 숫자, 좌표 순서 틀림, 잘린 파일)는 `None`을 돌려 **ezdxf가 원래대로** 읽습니다. 모듈이 없어도(개발 PC) 그대로 돕니다. 끄기: `TUNNEL_RUST=0` |
| 검증 | `tests/test_fast.py` — 실제 도면 **660장의 모든 태그**(종류·코드·값, 실수는 비트까지)가 ezdxf와 같음 (다름 0) |
| 빌드 | `tunnel-conv/Dockerfile`의 `rs` 단계(Rust 1.101, PyO3 0.23 abi3) → `tunnel_core.abi3.so` |
| Rust로 바꾸지 않은 것 | 엔티티 만들기·도면 분석 규칙·원본 그림(ezdxf drawing) — 바꾸면 결과가 달라질 위험이 크고, 프로파일상 한 곳에 몰린 시간이 없음 |

## 6. 시험

| 시험 | 명령 |
|---|---|
| 추출 규칙 | `python tunnel-conv/tests/test_dx.py` |
| Rust 읽기 = ezdxf | `python tunnel-conv/tests/test_fast.py 도면.dxf …` |
| 화면 문법 | `node --check`, eslint (오류 0) |
| 결과가 안 바뀌었는지 | 이전 판과 660장 결과 JSON 비교 (속도 변경마다) |

## 7. 배포

| 곳 | 방법 |
|---|---|
| 서버 | `docker compose up -d --build` (tunnel-app · tunnel-conv · MySQL, 선택 `--profile gpu` tunnel-render) |
| 웹 앱 | 브라우저에서 `/tunnel` → 설치(홈 화면에 추가) — `sw.js`가 화면 파일을 보관해 다시 열 때 빠름 |
| Windows·Android·iOS | `apps/tauri` + `.github/workflows/apps.yml` — [APPS.md](APPS.md) |
