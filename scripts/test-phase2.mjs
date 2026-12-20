import assert from 'node:assert/strict';
import { applyWorldMutation, createDefaultBlueprint, resolveMoodBiome } from '../api/_lib/worldBlueprint.js';
import { BiomeRegistry } from '../src/engine/biomes/BiomeRegistry.js';
import { TerrainField } from '../src/engine/terrain/TerrainField.js';
import { buildSculptableIslandGeometry } from '../src/engine/terrain/floatingDiskGeometry.js';

// 1. TerrainField real-time sculpting, void breach detection & lossless base64 codec
{
  const field = new TerrainField({
    grid: 64,
    worldRadius: 2.85,
    baseHeightFn: (x, z) => Math.max(0.05, 0.5 - Math.hypot(x, z) * 0.16),
    waterLevel: 0.12,
    defaultChannel: 'moss'
  });

  // Raise peak at center
  assert.equal(field.sculptHeight(0, 0, { radius: 0.65, strength: 0.45 }), true);
  assert.ok(field.sampleDelta(0, 0) > 0.35, 'Raised peak delta should be > 0.35');

  // Carve deep breach near island rim -> must trigger Void Waterfall breach
  field.sculptHeight(1.85, 0.0, { radius: 0.62, strength: -0.55 });
  field.sculptHeight(1.85, 0.0, { radius: 0.62, strength: -0.45 });
  assert.ok(field.voidBreaches.length >= 1, 'Rim carving must trigger at least 1 void waterfall breach');

  // Paint snow at (-0.6, 0.4) and sand at (0.5, -0.7)
  field.paintSplat(-0.6, 0.4, { radius: 0.6, channel: 'snow', strength: 0.9 });
  field.paintSplat(0.5, -0.7, { radius: 0.6, channel: 'sand', strength: 0.9 });
  assert.ok(field.sampleSplatAt(-0.6, 0.4).snow > 0.6, 'Snow splat weight should dominate');
  assert.ok(field.sampleSplatAt(0.5, -0.7).sand > 0.6, 'Sand splat weight should dominate');

  // Compact codec round-trip (heightDelta + splatmap)
  const hB64 = field.encodeHeightDeltaBase64();
  const sB64 = field.encodeSplatmapBase64();
  assert.ok(hB64.length > 0 && hB64.length < 16000, `heightDelta base64 compact (${hB64.length} chars)`);
  assert.ok(sB64.length > 0 && sB64.length < 16000, `splatmap base64 compact (${sB64.length} chars)`);

  const restored = new TerrainField({
    grid: 64,
    worldRadius: 2.85,
    baseHeightFn: (x, z) => Math.max(0.05, 0.5 - Math.hypot(x, z) * 0.16),
    waterLevel: 0.12
  });
  restored.decodeHeightDeltaBase64(hB64);
  restored.decodeSplatmapBase64(sB64);

  assert.ok(Math.abs(restored.sampleDelta(0, 0) - field.sampleDelta(0, 0)) < 0.002, 'Restored peak height matches');
  assert.ok(restored.sampleSplatAt(-0.6, 0.4).snow > 0.55, 'Restored snow splat matches');
  assert.ok(restored.voidBreaches.length >= 1, 'Restored void waterfall breaches match');

  // Apply to floating island mesh geometry
  const { geo, basePositions, topMask } = buildSculptableIslandGeometry({ radius: 2.6, radialSegs: 16, ringSegs: 32 });
  restored.applyToFloatingGeometry(geo, basePositions, topMask);
  assert.ok(geo.attributes.position.getY(0) > basePositions[1] + 0.3, 'Geometry vertex updated from heightDelta');

  // Server authoritative mutation persistence check
  const bp = createDefaultBlueprint({ planetId: 'FS-26-SCULPT', seed: 777 });
  const mut = applyWorldMutation(bp, {
    baseVersion: 1,
    clientTxId: 'tx_sculpt_01',
    ops: [
      { type: 'biome.switch', payload: { biomeId: 'island' } },
      { type: 'terrain.patchHeight', payload: { grid: 64, data: hB64 } },
      { type: 'terrain.patchSplat', payload: { data: sB64 } }
    ]
  });
  assert.equal(mut.status, 200);
  assert.equal(mut.blueprint.biomeId, 'island');
  assert.equal(mut.blueprint.terrain.heightDelta.data, hB64);
  assert.equal(mut.blueprint.terrain.splatmap.data, sB64);

  field.dispose();
  restored.dispose();
  geo.dispose();
}

// 2. Server-driven Mood -> Biome synthesis + rare wonder variants
{
  assert.equal(resolveMoodBiome({ moodText: '想看海和蓝眼泪', seed: 100 }).biomeId, 'island');
  assert.equal(resolveMoodBiome({ moodText: '微风吹过草原野花', seed: 100 }).biomeId, 'meadow');
  assert.equal(resolveMoodBiome({ moodText: '日落琥珀沙漠', seed: 100 }).biomeId, 'desert');
  assert.equal(resolveMoodBiome({ moodText: '雨夜森林萤火虫', seed: 100 }).biomeId, 'forest');
  assert.equal(resolveMoodBiome({ moodText: '高寒孤山雪峰', seed: 100 }).biomeId, 'mountain');
  assert.equal(resolveMoodBiome({ moodText: '沙漠', seed: 1005 }).wonderVariant, 'mirror_salt_lake');
  assert.equal(resolveMoodBiome({ moodText: '孤山', seed: 1020 }).wonderVariant, 'polar_floe');
}

// 3. All 5 IBiomeModule lazy plugins pass contract check via BiomeRegistry
{
  const reg = new BiomeRegistry();
  reg.register('mountain', () => import('../src/engine/biomes/MountainBiome.js'));
  reg.register('island', () => import('../src/engine/biomes/IslandBiome.js'));
  reg.register('meadow', () => import('../src/engine/biomes/MeadowBiome.js'));
  reg.register('desert', () => import('../src/engine/biomes/DesertBiome.js'));
  reg.register('forest', () => import('../src/engine/biomes/ForestBiome.js'));

  for (const id of ['mountain', 'island', 'meadow', 'desert', 'forest']) {
    const inst = await reg.instantiate(id);
    assert.equal(inst.id, id);
    assert.equal(typeof inst.getSculptTarget, 'function', `${id} must expose getSculptTarget()`);
    assert.equal(typeof inst.syncTerrainMesh, 'function', `${id} must expose syncTerrainMesh()`);
  }
}

console.log('✅ Phase 2 verification passed: TerrainField sculpt/breach/codec, Mutate persistence, Mood->Biome synthesis, and all 5 IBiomeModule plugins OK!');
