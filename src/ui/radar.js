// 원형 레이더 (명세 5.7): 진행 방향이 항상 위. 목적지(멀면 가장자리 화살표), 착륙 진입 경로, 높은 건물·산, 고리
import { approachInfo, headingToCompass } from '../game/world.js';
import gameplay from '../../config/gameplay.json';

const R = gameplay.radar;
const G = gameplay.guide;
const DEG = Math.PI / 180;

export function createRadar(canvas) {
  const size = R.sizePx;
  const dpr = Math.min(devicePixelRatio, 2);
  canvas.width = canvas.height = size * dpr;
  canvas.style.width = canvas.style.height = size + 'px';
  const g = canvas.getContext('2d');
  const c = size / 2, rad = c - 4;
  const scale = rad / R.rangeM;   // [px/m]

  // 세계 좌표 → 레이더 화면 (비행기 중심, 진행 방향이 위)
  let px = 0, pz = 0, cosH = 1, sinH = 0;
  function toScreen(x, z) {
    const dx = x - px, dz = z - pz;              // 동 = +x, 남 = +z
    const right = dx * cosH + dz * sinH;         // 비행기 오른쪽 성분
    const fwd = dx * sinH - dz * cosH;           // 비행기 앞쪽 성분
    return { x: c + right * scale, y: c - fwd * scale };
  }

  return {
    /** flight: 비행 상태, dest: 목적지 공항, obstacles: 주변 장애물 목록, rings: 주변 고리, collected: 통과한 고리 id */
    draw(flight, dest, obstacles, rings = [], collected = new Set()) {
      px = flight.pos.x; pz = flight.pos.z;
      const hd = headingToCompass(flight.heading) * DEG;   // 나침반 방향 [rad]
      cosH = Math.cos(hd); sinH = Math.sin(hd);
      const alt = flight.pos.y;

      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      g.save();
      g.beginPath(); g.arc(c, c, rad, 0, Math.PI * 2);
      g.fillStyle = 'rgba(8, 24, 40, 0.72)'; g.fill();
      g.clip();

      // 거리 고리 (1/2, 끝)
      g.strokeStyle = 'rgba(120, 220, 160, 0.35)'; g.lineWidth = 1;
      for (const k of [0.5, 1]) { g.beginPath(); g.arc(c, c, rad * k, 0, Math.PI * 2); g.stroke(); }

      // 장애물: 높은 건물 □, 산 ▲. 지금 고도보다 높으면 빨강
      for (const o of obstacles) {
        if (o.type === 'box' && o.h < R.tallBuildingM) continue;
        const cx = o.type === 'cone' ? o.x : (o.minX + o.maxX) / 2, cz = o.type === 'cone' ? o.z : (o.minZ + o.maxZ) / 2;
        const p = toScreen(cx, cz);
        if (Math.hypot(p.x - c, p.y - c) > rad) continue;
        g.fillStyle = o.h > alt ? 'rgba(255, 90, 80, 0.9)' : 'rgba(200, 210, 220, 0.55)';
        if (o.type === 'cone') {
          const s = Math.max(3, o.r * scale);
          g.beginPath(); g.moveTo(p.x, p.y - s); g.lineTo(p.x + s, p.y + s * 0.7); g.lineTo(p.x - s, p.y + s * 0.7); g.fill();
        } else {
          g.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
        }
      }

      // 고리: 분홍 동그라미. 높이가 비슷하면(±40 m) 진하게, 위/아래면 흐리게 + ▲/▼
      g.lineWidth = 2; g.font = 'bold 9px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const r of rings) {
        if (collected.has(r.id)) continue;
        const p = toScreen(r.x, r.z);
        if (Math.hypot(p.x - c, p.y - c) > rad) continue;
        const dy = r.y - alt;
        const near = Math.abs(dy) < 40;
        g.strokeStyle = near ? '#ff4fd8' : 'rgba(255, 120, 230, 0.55)';
        g.beginPath(); g.arc(p.x, p.y, 4.5, 0, Math.PI * 2); g.stroke();
        if (!near) { g.fillStyle = 'rgba(255, 170, 240, 0.9)'; g.fillText(dy > 0 ? '▲' : '▼', p.x + 9, p.y); }
      }

      // 목적지: 착륙 진입 경로(게이트 줄) + 활주로
      const ap = approachInfo(dest);
      const far = G.gateCount * G.gateSpacingM;
      const a0 = toScreen(ap.threshold.x - ap.landDir.x * far, ap.threshold.z - ap.landDir.z * far);
      const a1 = toScreen(ap.threshold.x, ap.threshold.z);
      g.setLineDash([4, 4]); g.strokeStyle = 'rgba(127, 240, 255, 0.9)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(a0.x, a0.y); g.lineTo(a1.x, a1.y); g.stroke(); g.setLineDash([]);
      const half = dest.runwayLength / 2;
      const r0 = toScreen(dest.x - dest.dir.x * half, dest.z - dest.dir.z * half);
      const r1 = toScreen(dest.x + dest.dir.x * half, dest.z + dest.dir.z * half);
      g.strokeStyle = '#ffd23f'; g.lineWidth = 5; g.lineCap = 'round';
      g.beginPath(); g.moveTo(r0.x, r0.y); g.lineTo(r1.x, r1.y); g.stroke();
      g.restore();

      // 테두리 + 방위 글자 (N이 실제 북쪽)
      g.strokeStyle = 'rgba(160, 230, 190, 0.8)'; g.lineWidth = 2;
      g.beginPath(); g.arc(c, c, rad, 0, Math.PI * 2); g.stroke();
      g.font = 'bold 13px "Malgun Gothic", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const [label, b] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
        const a = (b * DEG) - hd;
        g.fillStyle = label === 'N' ? '#ff7a70' : 'rgba(220, 235, 255, 0.85)';
        g.fillText(label, c + Math.sin(a) * (rad - 12), c - Math.cos(a) * (rad - 12));
      }

      // 목적지가 범위 밖이면 가장자리에 큰 노란 화살표 + 거리
      const dp = toScreen(dest.x, dest.z);
      const dd = Math.hypot(dp.x - c, dp.y - c);
      if (dd > rad - 6) {
        const ang = Math.atan2(dp.x - c, -(dp.y - c));   // 위 = 0, 시계방향
        const ex = c + Math.sin(ang) * (rad - 18), ey = c - Math.cos(ang) * (rad - 18);
        g.save(); g.translate(ex, ey); g.rotate(ang);
        g.fillStyle = '#ffd23f'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(0, -14); g.lineTo(11, 8); g.lineTo(0, 3); g.lineTo(-11, 8); g.closePath(); g.fill(); g.stroke();
        g.restore();
        const lx = c + Math.sin(ang) * (rad - 44), ly = c - Math.cos(ang) * (rad - 44);
        const label = `${dest.name} ${(Math.hypot(dest.x - px, dest.z - pz) / 1000).toFixed(1)}km`;
        g.font = 'bold 12px "Malgun Gothic", sans-serif';
        g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,0.85)'; g.strokeText(label, lx, ly);   // 장애물 위에서도 읽히게 테두리
        g.fillStyle = '#ffd23f'; g.fillText(label, lx, ly);
      }

      // 가운데 비행기
      g.fillStyle = '#ffffff';
      g.beginPath(); g.moveTo(c, c - 9); g.lineTo(c + 7, c + 7); g.lineTo(c, c + 3); g.lineTo(c - 7, c + 7); g.closePath(); g.fill();
      g.font = '11px sans-serif'; g.fillStyle = 'rgba(200,220,255,0.7)';
      g.fillText(`${R.rangeM / 1000} km`, c, size - 14);
    },
  };
}
