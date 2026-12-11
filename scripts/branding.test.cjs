const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { getPngInfo } = require('@expo/image-utils');
const config = require('../app.json').expo;
const root = path.resolve(__dirname, '..');

test('configured launcher, splash and browser assets use the orange brand', async () => {
  const splash = config.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen')[1];
  const images = [config.icon, config.android.adaptiveIcon.foregroundImage, config.web.favicon, splash.image];
  for (const image of images) {
    const { data } = await getPngInfo(path.resolve(root, image));
    let orange = 0;
    let blue = 0;
    let visible = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      visible += 1;
      if (data[i] > 180 && data[i + 1] > 30 && data[i + 1] < 190 && data[i + 2] < 80) orange += 1;
      if (data[i + 2] > data[i] + 20) blue += 1;
    }
    assert.ok(orange > visible * 0.4, `${image} must contain the approved orange logo`);
    assert.ok(blue < visible * 0.01, `${image} must not retain the blue brand`);
  }
  assert.equal(config.android.adaptiveIcon.backgroundColor, '#FF6500');
});

test('adaptive icon keeps the logo inside the Android safe zone', async () => {
  const { data, width, height } = await getPngInfo(path.resolve(root, config.android.adaptiveIcon.foregroundImage));
  assert.equal(width, 1024);
  assert.equal(height, 1024);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (x < 192 || x >= 832 || y < 192 || y >= 832) {
      assert.equal(data[(y * width + x) * 4 + 3], 0, 'launcher padding must stay transparent');
    }
  }
});
