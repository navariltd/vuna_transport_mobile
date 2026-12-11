import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/** Keep base64 below 1 MiB as well as the decoded image. Never queue a camera's full-resolution original. */
export async function prepareIncidentPhoto(asset: { uri: string; width: number; height: number }) {
  const image = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > 1280) image.resize(asset.width >= asset.height ? { width: 1280 } : { height: 1280 });
  const rendered = await image.renderAsync();
  const prepared = await rendered.saveAsync({ compress: 0.5, format: SaveFormat.JPEG });
  const file = new File(prepared.uri);
  if (!file.exists || file.size <= 0 || file.size > 700 * 1024) throw new Error('The photo is too large. Choose or take a smaller photo (under 1 MiB).');
  return { uri: prepared.uri, filename: `incident-${Date.now()}.jpg` };
}
