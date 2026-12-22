import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

async function setup({ width = 2400, height = 1200, tooLarge = false, failRead = false } = {}) {
  const canvas = {
    getContext() { return { fillRect() {}, drawImage() {} }; },
    toDataURL(_type, quality) {
      return `data:image/jpeg;base64,${"x".repeat(tooLarge || quality > 0.65 ? 700000 : 100)}`;
    }
  };
  class FileReader {
    readAsDataURL() {
      if (failRead) this.onerror();
      else { this.result = "data:image/png;base64,test"; this.onload(); }
    }
  }
  class Image {
    constructor() { this.width = width; this.height = height; }
    set src(value) { this.onload(); }
  }
  const source = (await readFile(new URL("../comike-log/memo-image.mjs", import.meta.url), "utf8"))
    .replace("export function", "function") + "\nglobalThis.compress = compressMemoImage;";
  const context = { FileReader, Image, document: { createElement: () => canvas } };
  vm.runInNewContext(source, context);
  return { compress: context.compress, canvas };
}

test("memo photos are resized proportionally and compressed within Firestore limits", async () => {
  const { compress, canvas } = await setup();
  assert.ok((await compress({})).startsWith("data:image/jpeg;base64,"));
  assert.equal(canvas.width, 1280);
  assert.equal(canvas.height, 640);
});

test("memo photo processing reports read and compression failures", async () => {
  await assert.rejects((await setup({ failRead: true })).compress({}), /画像を読み込めません/);
  await assert.rejects((await setup({ tooLarge: true })).compress({}), /圧縮できません/);
});
