import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

async function createProcessor(width, height, failRead = false) {
  const canvas = {
    getContext() { return { drawImage() {} }; },
    toDataURL(type, quality) { return `${type}:${quality}`; }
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
  const source = (await readFile(new URL("../home/avatar.mjs", import.meta.url), "utf8"))
    .replace("export function", "function") + "\nglobalThis.compress = compressAvatarImage;";
  const context = { FileReader, Image, document: { createElement: () => canvas } };
  vm.runInNewContext(source, context);
  return { compress: context.compress, canvas };
}

test("avatar resizing preserves aspect ratio and uses ramen's JPEG settings", async () => {
  const { compress, canvas } = await createProcessor(320, 200);
  assert.equal(await compress({}), "image/jpeg:0.78");
  assert.equal(canvas.width, 160);
  assert.equal(canvas.height, 100);
});

test("avatar read errors are reported", async () => {
  const { compress } = await createProcessor(100, 100, true);
  await assert.rejects(compress({}), /Unable to read image/);
});
