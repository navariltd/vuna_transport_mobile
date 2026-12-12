// Export native/browser assets from the existing approved orange logo.
// No recoloring or redrawing: Android only adds transparent safe-zone padding.
const { writeFile } = require('node:fs/promises');
const path = require('node:path');
const { generateImageAsync, generateImageBackgroundAsync, compositeImagesAsync } = require('@expo/image-utils');

async function main() {
  const projectRoot = path.resolve(__dirname, '..');
  const assets = path.join(projectRoot, 'assets');
  const src = path.join(assets, 'vuna-transport-logo.png');
  const image = async (size) => (await generateImageAsync({ projectRoot }, {
    src, width: size, height: size, resizeMode: 'contain', backgroundColor: 'transparent',
  })).source;
  const icon = await image(1024);
  await writeFile(path.join(assets, 'icon.png'), icon);
  await writeFile(path.join(assets, 'splash-icon.png'), icon);
  await writeFile(path.join(assets, 'favicon.png'), await image(48));
  const canvas = { width: 1024, height: 1024, resizeMode: 'contain' };
  const transparent = await generateImageBackgroundAsync({ ...canvas, backgroundColor: 'transparent' });
  await writeFile(path.join(assets, 'android-icon-foreground.png'), await compositeImagesAsync({
    foreground: await image(640), background: transparent, x: 192, y: 192,
  }));
  await writeFile(path.join(assets, 'android-icon-background.png'),
    await generateImageBackgroundAsync({ ...canvas, backgroundColor: '#FF6500' }));
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
