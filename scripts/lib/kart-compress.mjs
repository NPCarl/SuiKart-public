// Geometry compression shared by the kart model scripts: quantized
// attributes (KHR_mesh_quantization) packed with EXT_meshopt_compression. The game decodes it with three's
// MeshoptDecoder (src/modelLoader.ts), which needs 'wasm-unsafe-eval' in the CSP (public/_headers).
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { reorder, quantize } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

/**
 * Quantizing writes a dequantize scale/offset into the transform of the node that holds each mesh. The game spins
 * and steers wheel_XX nodes (rotation about their own pivot), so each wheel's mesh first moves into a child node
 * `wheel_XX_parts` and the wheel node stays a clean pivot. The race-wheel nodes (race_wheel_XX) are never animated
 * themselves (they ride inside wheel_XX) and keep their meshes.
 */
export function isolateWheelMeshes(doc) {
  for (const node of doc.getRoot().listNodes()) {
    if (!/^wheel_(FL|FR|RL|RR)$/.test(node.getName()) || !node.getMesh()) continue;
    const parts = doc.createNode(node.getName() + '_parts').setMesh(node.getMesh());
    node.setMesh(null).addChild(parts);
  }
}

/** Already compressed by an earlier run? */
export const isCompressed = (doc) =>
  doc
    .getRoot()
    .listExtensionsUsed()
    .some((e) => e.extensionName === 'EXT_meshopt_compression');

/** Quantize and meshopt-compress every mesh (compression itself happens when the document is written). */
export async function compressKartGeometry(doc) {
  await MeshoptEncoder.ready;
  isolateWheelMeshes(doc);
  await doc.transform(
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    // Bits chosen to be invisible at kart size: positions 1/16384 of the model's extent, UVs a quarter texel at 4K.
    quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 14, quantizeColor: 8 }),
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
}
