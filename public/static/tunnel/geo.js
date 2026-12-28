// 터널관리 — 좌표 변환(GRS80 TM ↔ 경위도)과 웹 지도 조각 번호. 의존성 없는 순수 함수 (pyproj와 1mm 안 일치)
export const TMC = { 5185: [125, 600000], 5186: [127, 600000], 5187: [129, 600000], 5188: [131, 600000], 5181: [127, 500000], 5179: [127.5, 2000000, 1000000, 0.9996] };   // [중앙 경선, 가산 북, 가산 동(200000), 축척계수(1)], 위도 원점 38°, GRS80 — 5179 = 국토정보플랫폼 격자
export const GA = 6378137, GF = 1 / 298.257222101, GE2 = GF * (2 - GF), GEP2 = GE2 / (1 - GE2), RAD = Math.PI / 180;
export const mArc = f => GA * ((1 - GE2 / 4 - 3 * GE2 ** 2 / 64 - 5 * GE2 ** 3 / 256) * f - (3 * GE2 / 8 + 3 * GE2 ** 2 / 32 + 45 * GE2 ** 3 / 1024) * Math.sin(2 * f) + (15 * GE2 ** 2 / 256 + 45 * GE2 ** 3 / 1024) * Math.sin(4 * f) - (35 * GE2 ** 3 / 3072) * Math.sin(6 * f));
export function tmFwd(lat, lon, crs) { const [l0, FN, FE = 200000, k0 = 1] = TMC[crs] || TMC[5186], f = lat * RAD, n = GA / Math.sqrt(1 - GE2 * Math.sin(f) ** 2), T = Math.tan(f) ** 2, C = GEP2 * Math.cos(f) ** 2, a = (lon - l0) * RAD * Math.cos(f);
  const E = FE + k0 * n * (a + (1 - T + C) * a ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * GEP2) * a ** 5 / 120);
  const N = FN + k0 * ((mArc(f) - mArc(38 * RAD)) + n * Math.tan(f) * (a * a / 2 + (5 - T + 9 * C + 4 * C * C) * a ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * GEP2) * a ** 6 / 720));
  return { N, E }; }
export function tmInv(N, E, crs) { const [l0, FN, FE = 200000, k0 = 1] = TMC[crs] || TMC[5186], m = mArc(38 * RAD) + (N - FN) / k0, mu = m / (GA * (1 - GE2 / 4 - 3 * GE2 ** 2 / 64 - 5 * GE2 ** 3 / 256)), e1 = (1 - Math.sqrt(1 - GE2)) / (1 + Math.sqrt(1 - GE2));
  const f1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const C1 = GEP2 * Math.cos(f1) ** 2, T1 = Math.tan(f1) ** 2, s2 = 1 - GE2 * Math.sin(f1) ** 2, N1 = GA / Math.sqrt(s2), R1 = GA * (1 - GE2) / s2 ** 1.5, D = (E - FE) / (N1 * k0);
  const lat = f1 - (N1 * Math.tan(f1) / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * GEP2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * GEP2 - 3 * C1 * C1) * D ** 6 / 720);
  const lon = l0 * RAD + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * GEP2 + 24 * T1 * T1) * D ** 5 / 120) / Math.cos(f1);
  return { lat: lat / RAD, lon: lon / RAD }; }
export const tileXY = (lat, lon, z) => { const n = 2 ** z, f = lat * RAD; return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(f) + 1 / Math.cos(f)) / Math.PI) / 2 * n]; };
export const tileLL = (x, y, z) => { const n = 2 ** z; return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / RAD, lon: x / n * 360 - 180 }; };
