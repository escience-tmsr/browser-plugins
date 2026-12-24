const fs = require("fs");
const path = require("path");
const vm = require("vm");

const EXTENSION_FOLDER = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_FOLDER, "manifest.json"), "utf8"));

// Firefox runs the scripts of a list in one global scope, where a second top-level const of the same name is an error
function compileTogether(scriptPaths) {
  const scriptTexts = scriptPaths.map((scriptPath) => fs.readFileSync(path.join(EXTENSION_FOLDER, scriptPath), "utf8"));
  return () => new vm.Script(scriptTexts.join("\n;\n"));
}

describe("manifest.json", () => {
  test("keeps the background script loaded, so the progress table survives a pause between DOIs", () => {
    expect(manifest.background.persistent).toBe(true);
  });

  test("lists background scripts without top-level names in common", () => {
    expect(compileTogether(manifest.background.scripts)).not.toThrow();
  });

  test("lists content scripts without top-level names in common", () => {
    expect(compileTogether(manifest.content_scripts[0].js)).not.toThrow();
  });
});
