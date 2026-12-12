import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { EvidencePhoto } from '../evidence/types';

/** Bound decoded size and upload size; never queue a full-resolution original. */
export async function prepareIncidentPhoto(
  asset: { uri: string; width: number; height: number },
  source: EvidencePhoto['source'] = 'Unknown',
): Promise<EvidencePhoto> {
  const image = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > 1280) image.resize(asset.width >= asset.height ? { width: 1280 } : { height: 1280 });
  const rendered = await image.renderAsync();
  for (const compress of [0.5, 0.35, 0.2]) {
    const prepared = await rendered.saveAsync({ compress, format: SaveFormat.JPEG });
    const file = new File(prepared.uri);
    if (file.exists && file.size > 0 && file.size <= 700 * 1024) {
      const id = randomUUID();
      return { id, uri: prepared.uri, filename: `evidence-${id}.jpg`, source };
    }
    if (file.exists) file.delete();
  }
  throw new Error('The photo is too large. Choose or take another photo (maximum 700 KiB).');
}
