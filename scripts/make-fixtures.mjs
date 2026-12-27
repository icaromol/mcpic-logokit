import { readFileSync, writeFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const image = await loadImage(
  readFileSync("fixtures/editor-export-transparent.png"),
);
const canvas = createCanvas(image.width, image.height);
const context = canvas.getContext("2d");
context.fillStyle = "#ffffff";
context.fillRect(0, 0, image.width, image.height);
context.drawImage(image, 0, 0);
writeFileSync("fixtures/opaque.png", canvas.toBuffer("image/png"));
writeFileSync("fixtures/photo.jpg", canvas.toBuffer("image/jpeg"));
