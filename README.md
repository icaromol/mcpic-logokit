# mcpic-logokit

Brand kit from an icon and a wordmark, offline: SVG, PNG, WebP, vector PDF, favicon, app icons and a social preview.

[![npm](https://img.shields.io/npm/v/@mcpic/logokit)](https://www.npmjs.com/package/@mcpic/logokit)
[![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D24-brightgreen)

<p><a href="https://github.com/icaromol/mcpic"><img src="https://raw.githubusercontent.com/icaromol/mcpic/main/brand/icon-48.png" alt="" width="20" height="20"></a> Part of <a href="https://github.com/icaromol/mcpic">mcpic</a>, free image tools for AI agents.</p>

This package is the logo kit engine of the suite, used by the mcpic MCP server (`@mcpic/mcp`, repository https://github.com/icaromol/mcpic).

```sh
npm install @mcpic/logokit
```

![Kit of the mcpic logo: three layouts in five colour schemes](https://raw.githubusercontent.com/icaromol/mcpic-logokit/main/docs/images/kit.png)

## MCP tool: `logokit`

Covers a brand kit, favicon and app icons. Exported from `@mcpic/logokit/mcp` as `tools`, for an MCP server to register.

The name `logokit` ships with the next release and is not published on npm yet.

| Parameter | Required | Meaning |
| --- | --- | --- |
| `icon_path` | yes | Absolute path to an SVG, PNG or JPEG |
| `wordmark_path` | no | The same, for the name in outlines. Without it only the icon layout is made |
| `output_dir` | yes | Absolute path. Nothing is overwritten |
| `name` | no | Kit name, defaults to the icon file name. Letters, digits, `.`, `_`, `-` |
| `remove_background` | no | Default `true`. When `false`, opaque images are refused |
| `without_label` | no | Default `true`. When `false`, no `-noplate` files are made |
| `per_letter_colors` | no | Default `true`. When `false`, paths are not split and each path gets one colour: faster on complex logos |

It writes `<output_dir>/<name>/` and `<name>.zip`:

- layouts `icon`, `wordmark`, `horizontal`, `stacked`
- schemes `color-on-dark`, `color-dark`, `color-light`, `white`, `black`, and `white-noplate`, `black-noplate` when a layout has a label behind its content. A layout gets them only if every labelled art in it separates cleanly: they are omitted, with a warning, when the content is too small or splits into too many parts
- each as `.svg`, `.png`, `.webp` and `.pdf`
- `favicon.ico`, `icons/icon-{180,192,400,512}.png`, `social-preview.png` (1280x640)

## Version 0.3: known limits

SVG is the supported input. **PNG and JPEG are experimental.**

- **Speed:** a kit usually takes a few seconds.
- **Traced images** are reduced to at most 24 colours, so gradients become bands and fine detail can blur.
- **EXIF orientation:** applied to PNG and JPEG; EXIF data whose orientation cannot be read reliably is refused.
- **Removed backgrounds:** every pixel of the background colour becomes transparent, including white inside the artwork. A dark frame around the image can be read as the background. Fading or busy backgrounds are refused.
- **Refused in SVG:** live `<text>` (convert to outlines), masks, filters, images and patterns.
- **Gradients:** colour PDFs are skipped.
- **White and black:** inner shapes are cut out and traced again; check the warnings. With a label, `white`/`black` keep it and cut the content out; `-noplate` drops the label and keeps the content. A see-through hole inside a shape that is cut (an eye in a mask) stays inked.
- **Dark schemes:** colours under 3:1 on the dark page are lightened, and near-black ones turn light. When that light tone would stop reading against a colour beside the shape, as in an outline around white, the ink is lightened only as far as 3:1 on the dark page needs, if that gives the better worst contrast against those colours. Shapes inside the logo keep their colour, unless all the near-black ink in there is under 3:1 against everything around it: then it turns light too.

## Offline

Everything runs locally; no network access is needed to build a kit.

## Contributing

See [CONTRIBUTING](CONTRIBUTING.md), [SECURITY](SECURITY.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[AGPL-3.0-or-later](LICENSE)
