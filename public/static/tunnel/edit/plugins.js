/* ✏️ 편집 기능 목록 — 여기에 모듈 경로를 넣고 빼면 기능이 붙고 빠짐.
   기능을 바꾸려면: 같은 id를 내는 새 파일을 만들어 이 목록에서 옛 파일 대신 넣음 (또는 뒤에 두면 덮어씀).
   모듈 형식: export default [{ id, icon, label, title, down/move/up… }]  (저장 기능은 kind: 'export', run(ed))
   도구 막대에는 이 순서대로 나옴. */
export default [
  './tools/draw.js',      // ✋ 이동 · ✂️ 자르기 · 📐 선 · ▭ 사각형 · ◯ 원 · ➜ 화살표 · ✍️ 자유선 · 🔤 글자
  './tools/measure.js',   // 📏 거리 재기
  './tools/erase.js',     // 🧽 부분 지우기 · 🗑️ 레이어 지우기
  './export/files.js',    // 📐 DXF · 📄 PDF(A4·A3) · 🖼️ PNG · 🖨️ 인쇄
];
