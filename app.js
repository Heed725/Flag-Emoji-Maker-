"use strict";

const preview = document.querySelector("#emoji");
const fileInput = document.querySelector("#file");
const folderInput = document.querySelector("#folder");
const choose = document.querySelector("#choose");
const chooseFolder = document.querySelector("#choose-folder");
const downloadZip = document.querySelector("#download-zip");
const batchSummary = document.querySelector("#batch-summary");
const batchCount = document.querySelector("#batch-count");
const clear = document.querySelector("#clear");
const batchProgress = document.querySelector("#batch-progress");
const progress = document.querySelector("#progress");
const cancel = document.querySelector("#cancel");
const drop = document.querySelector("#drop");
const status = document.querySelector("#status");
const download = document.querySelector("#download");
const thumbnail = document.querySelector("#thumbnail");
const filename = document.querySelector("#filename");
const fileInfo = document.querySelector("#file-info");
const dimensions = document.querySelector("#dimensions");

const flag = { x: 25, y: 93, width: 459, height: 326 };
const canvasSize = 512;
const acceptedTypes = /\.(png|svg|jpe?g|webp)$/i;
const maxFileSize = 25 * 1024 * 1024;
let selection = 0;
let imageName = "latveria";
let thumbnailUrl;
let files = [];
let exporting = false;
let cancelled = false;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}

function pixelsOf(image, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

const template = Promise.all([loadImage("wave-mask.png"), loadImage("shading.png")])
  .then(([mask, shade]) => {
    const alpha = pixelsOf(mask, flag.width, flag.height);
    const shading = pixelsOf(shade, 461, 331);
    const columns = Array.from({ length: flag.width }, (_, x) => {
      const covered = y => alpha[4 * (y * flag.width + x)] > 0;
      let top = 0;
      let bottom = flag.height - 1;
      while (top < bottom && !covered(top)) top++;
      while (bottom > top && !covered(bottom)) bottom--;
      return { top, bottom };
    });
    return { alpha, shading, columns };
  });

function render(image, { alpha, shading, columns }, target) {
  const context = target.getContext("2d");
  const frame = context.createImageData(canvasSize, canvasSize);
  const samplingWidth = 2 * flag.width;
  const samplingHeight = 2 * flag.height;
  const source = pixelsOf(image, samplingWidth, samplingHeight);

  for (let x = 0; x < flag.width; x++) {
    const { top, bottom } = columns[x];
    for (let y = top; y <= bottom; y++) {
      const mask = alpha[4 * (y * flag.width + x)] / 255;
      const sourceY = (y - top) / Math.max(bottom - top, 1) * (samplingHeight - 1);
      const upper = Math.floor(sourceY);
      const fraction = sourceY - upper;
      const upperPixel = 4 * (upper * samplingWidth + 2 * x);
      const lowerPixel = 4 * (Math.min(upper + 1, samplingHeight - 1) * samplingWidth + 2 * x);
      const output = 4 * ((y + flag.y) * canvasSize + x + flag.x);
      const shadePixel = 4 * ((y + 4) * 461 + x + 1);
      const shadeAlpha = shading[shadePixel + 3] / 255;

      for (let channel = 0; channel < 4; channel++) {
        const a = (source[upperPixel + channel] + source[upperPixel + 4 + channel]) / 2;
        const b = (source[lowerPixel + channel] + source[lowerPixel + 4 + channel]) / 2;
        const value = a + (b - a) * fraction;
        const multiplier = channel === 3 ? mask : 1 - shadeAlpha * (1 - shading[shadePixel + channel] / 255);
        frame.data[output + channel] = value * multiplier;
      }
    }
  }

  context.putImageData(frame, 0, 0);
}

function showStatus(message, kind = "error") {
  status.textContent = message;
  status.dataset.kind = kind;
  status.hidden = !message;
}

function checkDimensions(image) {
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 64000000) {
    throw new Error("Image must have fewer than 64 million pixels.");
  }
}

function labelFor(file) {
  return file.name.replace(acceptedTypes, "").trim() || "flag";
}

async function setArtwork(file) {
  const current = ++selection;
  download.disabled = true;
  const url = file ? URL.createObjectURL(file) : "latveria.png";
  let applied = false;
  try {
    const [image, shape] = await Promise.all([loadImage(url), template]);
    if (current !== selection) return;
    checkDimensions(image);

    render(image, shape, preview);
    if (thumbnailUrl) URL.revokeObjectURL(thumbnailUrl);
    thumbnailUrl = file ? url : null;
    thumbnail.src = url;
    thumbnail.hidden = false;
    applied = true;
    filename.textContent = file ? file.name : "Latveria";
    filename.title = filename.textContent;
    fileInfo.textContent = file ? image.naturalWidth + " × " + image.naturalHeight + " px" : "Example flag";
    imageName = file ? labelFor(file) : "latveria";
    preview.setAttribute("aria-label", "Waving flag emoji from " + imageName);
    download.disabled = false;
  } catch {
    if (current !== selection) return;
    preview.getContext("2d").clearRect(0, 0, canvasSize, canvasSize);
    preview.setAttribute("aria-label", "No preview available");
    filename.textContent = file ? file.name : "Latveria";
    filename.title = filename.textContent;
    fileInfo.textContent = "Preview unavailable";
    thumbnail.hidden = true;
    showStatus(file ? "The first image couldn’t be previewed." : "The example couldn’t load. Refresh the page to try again.");
  } finally {
    if (file && !applied) URL.revokeObjectURL(url);
  }
}

function updateSelection() {
  const count = files.length;
  batchSummary.hidden = count === 0;
  batchCount.textContent = count + (count === 1 ? " image selected" : " images selected");
  downloadZip.hidden = count < 2;
}

function appendFiles(incoming) {
  if (exporting || !incoming.length) return;
  const valid = Array.from(incoming).filter(file => acceptedTypes.test(file.name) && file.size && file.size <= maxFileSize);
  const skipped = incoming.length - valid.length;
  if (!valid.length) {
    showStatus("Choose PNG, SVG, JPG or WebP files up to 25 MB each.");
    return;
  }
  const firstSelection = files.length === 0;
  files = files.concat(valid);
  updateSelection();
  if (firstSelection) setArtwork(valid[0]);
  showStatus(skipped ? "Skipped " + skipped + " unsupported or oversized " + (skipped === 1 ? "file." : "files.") : "");
}

choose.addEventListener("click", () => fileInput.click());
chooseFolder.addEventListener("click", () => folderInput.click());
for (const input of [fileInput, folderInput]) {
  input.addEventListener("change", () => {
    appendFiles(input.files);
    input.value = "";
  });
}
clear.addEventListener("click", () => {
  files = [];
  updateSelection();
  showStatus("");
  setArtwork();
});

let dragDepth = 0;
drop.addEventListener("dragenter", event => {
  event.preventDefault();
  dragDepth++;
  drop.classList.add("drag");
});
drop.addEventListener("dragover", event => { event.preventDefault(); });
drop.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    drop.classList.remove("drag");
  }
});
drop.addEventListener("drop", event => {
  event.preventDefault();
  dragDepth = 0;
  drop.classList.remove("drag");
  appendFiles(event.dataTransfer.files);
});
window.addEventListener("dragover", event => {
  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
});
window.addEventListener("drop", event => {
  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
});

function exportSize() {
  return Number(document.querySelector('input[name="size"]:checked').value);
}

const sizeControls = document.querySelectorAll('input[name="size"]');
sizeControls.forEach(input => {
  input.addEventListener("change", () => {
    const size = exportSize();
    dimensions.textContent = size + " × " + size + " px";
  });
});

function encodePng(source, resized, size) {
  const context = resized.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.clearRect(0, 0, size, size);
  context.drawImage(source, 0, 0, size, size);
  return new Promise((resolve, reject) => {
    resized.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG encoding failed.")), "image/png");
  });
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function canvasAt(size) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  return canvas;
}

download.addEventListener("click", async () => {
  const size = exportSize();
  const name = imageName + "-emoji-" + size + ".png";
  try {
    downloadBlob(await encodePng(preview, canvasAt(size), size), name);
  } catch {
    showStatus("The PNG couldn’t be created. Try downloading again.");
  }
});

function setExporting(active) {
  exporting = active;
  batchProgress.hidden = !active;
  cancel.disabled = false;
  for (const control of [choose, chooseFolder, clear, downloadZip, ...sizeControls]) {
    control.disabled = active;
  }
}

function zipEntryName(file, size, usedNames) {
  const stem = labelFor(file).replace(/[<>:"/\\|?*\p{Cc}]/gu, "_").slice(0, 180);
  const base = stem + "-emoji-" + size;
  let name = base + ".png";
  for (let suffix = 2; usedNames.has(name.toLowerCase()); suffix++) {
    name = base + "-" + suffix + ".png";
  }
  usedNames.add(name.toLowerCase());
  return name;
}

cancel.addEventListener("click", () => {
  cancelled = true;
  cancel.disabled = true;
});

downloadZip.addEventListener("click", async () => {
  const size = exportSize();
  const total = files.length;
  const zip = new EmojiZip();
  const resized = canvasAt(size);
  const full = canvasAt(canvasSize);
  const usedNames = new Set();
  const failures = [];
  let converted = 0;
  setExporting(true);
  cancelled = false;
  progress.max = total;
  progress.value = 0;
  showStatus("Converting " + total + " flags…", "success");

  try {
    const shape = await template;
    for (const [index, file] of files.entries()) {
      if (cancelled) break;
      const url = URL.createObjectURL(file);
      let png;
      try {
        const image = await loadImage(url);
        checkDimensions(image);
        render(image, shape, full);
        png = await encodePng(full, resized, size);
      } catch {
        failures.push(file.webkitRelativePath || file.name);
      } finally {
        URL.revokeObjectURL(url);
      }
      if (cancelled) break;
      if (png) {
        await zip.add(zipEntryName(file, size, usedNames), png);
        converted++;
      }
      progress.value = index + 1;
    }

    if (cancelled) {
      showStatus("Batch conversion cancelled.", "success");
    } else if (converted === 0) {
      showStatus("None of the selected images could be converted.");
    } else {
      if (failures.length) {
        const report = "The following images could not be opened or converted:\n\n" + failures.join("\n") + "\n";
        await zip.add("conversion-report.txt", new Blob([report]));
      }
      downloadBlob(zip.finish(), "flag-emojis-" + size + ".zip");
      showStatus(converted + " emojis exported" + (failures.length ? " · " + failures.length + " failed. See the report in the ZIP." : "."), "success");
    }
  } catch (error) {
    showStatus(error instanceof RangeError ? error.message : "The ZIP couldn’t be created. Try exporting again.");
  } finally {
    setExporting(false);
  }
});

setArtwork();
