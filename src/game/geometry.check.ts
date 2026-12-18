import {
  circleOverlapsRect,
  computeMirrors,
  computeShadowPolygon,
  evaluateLightExposure,
  isPointInCastShadow,
  resolveCircleRect,
} from './geometry';
import { LEVELS } from './levels';
import { WORLD } from './types';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    throw new Error(`GEOMETRY CHECK FAILED: ${msg}`);
  }
}

// 1. Validate analytical shadow vs extrusion sanity
{
  const pillar = { id: 't', x: 0, y: 0, w: 60, h: 60, height: 40, kind: 'pillar' as const };
  assert(isPointInCastShadow({ x: 120, y: 0 }, Math.PI, [pillar]), 'East point should be shaded when sun is West');
  assert(!isPointInCastShadow({ x: -120, y: 0 }, Math.PI, [pillar]), 'West point should be sunlit when sun is West');
  assert(isPointInCastShadow({ x: 0, y: 120 }, -Math.PI * 0.5, [pillar]), 'South point should be shaded when sun is North');
  assert(!isPointInCastShadow({ x: 0, y: -120 }, -Math.PI * 0.5, [pillar]), 'North point should be sunlit when sun is North');
  const poly = computeShadowPolygon(pillar, Math.PI * 0.25);
  assert(poly.length >= 4, 'Shadow polygon must have at least 4 vertices');
}

// 2. Validate mirror blocking logic
{
  const blocker = { id: 'b', x: 0, y: -80, w: 60, h: 60, height: 40, kind: 'pillar' as const };
  const beamStopper = { id: 's', x: 120, y: 0, w: 60, h: 60, height: 40, kind: 'pillar' as const };
  const mirror = { id: 'm', x: 0, y: 0, beamAngle: 0, width: 36 };

  const mNorth = computeMirrors([mirror], -Math.PI * 0.5, [blocker, beamStopper])[0];
  assert(!mNorth.active, 'Mirror should switch off when shaded by pillar to its North');

  const mSouth = computeMirrors([mirror], Math.PI * 0.5, [blocker, beamStopper])[0];
  assert(mSouth.active, 'Mirror should activate when exposed to South sun');
  assert(mSouth.blockedBy === 's', 'Mirror beam should stop at eastern beamStopper');
  assert(Math.abs(mSouth.beamEnd.x - 90) < 1e-3, `Mirror beamEnd.x expected 90, got ${mSouth.beamEnd.x}`);
}

// 3. Validate circle vs rect ejection
{
  const rect = { id: 'r', x: 0, y: 0, w: 40, h: 40, height: 30, kind: 'pillar' as const };
  const res = resolveCircleRect(25, 0, 10, rect);
  assert(res.collided, 'Should report collision');
  assert(Math.abs(res.x - 30) < 1e-3, `Expected ejected x=30, got ${res.x}`);
}

// 4. Validate all 6 handcrafted levels
for (const lvl of LEVELS) {
  const mirrors = computeMirrors(lvl.mirrors, lvl.startSunAngle, lvl.obstacles);

  // Bounds check
  assert(
    Math.abs(lvl.playerStart.x) <= WORLD.HALF_W - 25 &&
      Math.abs(lvl.playerStart.y) <= WORLD.HALF_H - 25,
    `Stage ${lvl.id} playerStart out of safe bounds`,
  );
  assert(
    Math.abs(lvl.gate.x) <= WORLD.HALF_W - 35 &&
      Math.abs(lvl.gate.y) <= WORLD.HALF_H - 35,
    `Stage ${lvl.id} gate out of safe bounds`,
  );

  // Player start must not overlap obstacles
  for (const obs of lvl.obstacles) {
    assert(
      !circleOverlapsRect(lvl.playerStart.x, lvl.playerStart.y, WORLD.PLAYER_RADIUS + 2, obs),
      `Stage ${lvl.id} playerStart overlaps obstacle ${obs.id}`,
    );
    assert(
      !circleOverlapsRect(lvl.gate.x, lvl.gate.y, WORLD.GATE_RADIUS, obs),
      `Stage ${lvl.id} gate overlaps obstacle ${obs.id}`,
    );
  }

  // Player start MUST be safely shaded!
  const startLight = evaluateLightExposure(lvl.playerStart, lvl.startSunAngle, lvl.obstacles, mirrors);
  assert(
    !startLight.isLit,
    `Stage ${lvl.id} playerStart (${lvl.playerStart.x}, ${lvl.playerStart.y}) must spawn in shadow! (inCastShadow=${startLight.inCastShadow}, inMirrorBeam=${startLight.inMirrorBeam})`,
  );

  // Collectibles check
  const chimeCount = lvl.collectibles.filter((c) => c.kind === 'chime').length;
  assert(chimeCount >= 1, `Stage ${lvl.id} must have at least 1 chime`);
  for (const c of lvl.collectibles) {
    assert(
      Math.abs(c.x) <= WORLD.HALF_W - 30 && Math.abs(c.y) <= WORLD.HALF_H - 30,
      `Stage ${lvl.id} collectible ${c.id} near/out of bounds`,
    );
    for (const obs of lvl.obstacles) {
      assert(
        !circleOverlapsRect(c.x, c.y, 16, obs),
        `Stage ${lvl.id} collectible ${c.id} overlaps obstacle ${obs.id}`,
      );
    }
  }

  // Mirrors must not overlap obstacles
  for (const m of lvl.mirrors) {
    for (const obs of lvl.obstacles) {
      assert(
        !circleOverlapsRect(m.x, m.y, WORLD.MIRROR_RADIUS + 2, obs),
        `Stage ${lvl.id} mirror ${m.id} overlaps obstacle ${obs.id}`,
      );
    }
  }

  // Sentinels & patrol waypoints must not overlap obstacles
  for (const s of lvl.sentinels) {
    for (const obs of lvl.obstacles) {
      assert(
        !circleOverlapsRect(s.x, s.y, WORLD.SENTINEL_RADIUS + 2, obs),
        `Stage ${lvl.id} sentinel ${s.id} overlaps obstacle ${obs.id}`,
      );
      for (const wp of s.patrol ?? []) {
        assert(
          !circleOverlapsRect(wp.x, wp.y, WORLD.SENTINEL_RADIUS, obs),
          `Stage ${lvl.id} sentinel ${s.id} patrol (${wp.x},${wp.y}) overlaps obstacle ${obs.id}`,
        );
      }
    }
  }
}

console.log(`All geometry & ${LEVELS.length} level checks passed!`);
