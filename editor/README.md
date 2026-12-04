# html2lvgl editor

A visual editor for html2lvgl IR files. Work in progress: today it views a page, edits widget attributes, drags and resizes widgets on the picture, adds, reorders and removes widgets, and saves the edits as the page's sidecar (milestones M1 to M4). The design, scope and milestone plan are in [../EDITOR.md](../EDITOR.md); how to run it is under [Running the editor](../EDITOR.md#running-the-editor).

```bash
html2lvgl --build-render && html2lvgl --preview-api --workspace .   # terminal 1 (--workspace: where sidecars are saved)
cd editor && npm ci && npm run dev                    # terminal 2
```

Optionally, draw with LVGL in WebAssembly in the page instead of through the preview API (needs Emscripten; see [Running the editor](../EDITOR.md#running-the-editor)):

```bash
npm run build:wasm   # writes wasm/; then npm run dev or npm run build, which bundle it (with a content hash)
```

`?engine=api` or `?engine=wasm` in the editor's URL forces one engine. To preview a page that uses custom fonts, start the preview API with `--fonts <dir>` (the directory of converted `<key>.bin` fonts); both engines then draw them. To host the editor as a static site, with no server at all (the page draws everything in the browser, edits and fonts are downloaded and opened as files, and the browser keeps your work between visits), run `npm run build:static` and upload `dist-static/`; see [Hosting the editor as a static site](../EDITOR.md#hosting-the-editor-as-a-static-site). This directory is not part of the published npm package.
