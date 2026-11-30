/**
 * Export the current mermaid diagram as PNG, SVG, or raw code.
 */

import { canvasSvg } from "./canvas-export";

function previewSvg(root: HTMLElement): SVGSVGElement {
  const original = root.querySelector("svg");
  if (!original) throw new Error("Wait for the preview to render before exporting.");
  // Start with the sanitized preview, including Mermaid and Eulard style rules.
  const clone = original.cloneNode(true) as SVGSVGElement;
  const box = original.viewBox.baseVal;
  if (box.width && box.height) {
    clone.setAttribute("width", String(Math.ceil(box.width)));
    clone.setAttribute("height", String(Math.ceil(box.height)));
    clone.style.maxWidth = "none";
  }
  // Standalone documents do not inherit the page's reset or typography.
  const labels = original.querySelectorAll<HTMLElement>("foreignObject *");
  clone.querySelectorAll<HTMLElement>("foreignObject *").forEach((element, i) => {
    const css = getComputedStyle(labels[i]);
    for (const key of ["margin", "padding", "line-height", "font", "color", "white-space", "box-sizing"]) {
      element.style.setProperty(key, css.getPropertyValue(key));
    }
  });
  return clone;
}

export async function exportAsSvg(code: string): Promise<string> {
  const root = document.querySelector<HTMLElement>("[data-export-canvas], [data-export-preview]");
  if (!root) throw new Error("Open the diagram preview or visual canvas to export an image.");
  const canvas = root.hasAttribute("data-export-canvas");
  const sourceAttribute = canvas ? "data-export-canvas" : "data-export-preview";
  if (root.getAttribute(sourceAttribute) !== code) {
    // Chat can request an export immediately after changing the source.
    await new Promise<void>((resolve, reject) => {
      const observer = new MutationObserver(() => {
        if (root.getAttribute(sourceAttribute) !== code) return;
        observer.disconnect();
        clearTimeout(timeout);
        resolve();
      });
      const timeout = setTimeout(() => {
        observer.disconnect();
        reject(new Error("The current diagram has not rendered. Check the code and try exporting again."));
      }, 3000);
      observer.observe(root, { attributes: true, attributeFilter: [sourceAttribute] });
    });
  }
  if (!root.isConnected || root.getAttribute(sourceAttribute) !== code) {
    throw new Error("The diagram changed during export. Try again.");
  }
  const svg = canvas ? canvasSvg(root) : previewSvg(root);
  return new XMLSerializer().serializeToString(svg);
}

export async function downloadSvg(code: string, filename: string) {
  const svg = await exportAsSvg(code);
  const blob = new Blob([svg], { type: "image/svg+xml" });
  downloadBlob(blob, `${filename}.svg`);
}

export async function downloadPng(code: string, filename: string) {
  const svg = await exportAsSvg(code);

  // Chrome taints a canvas drawn from a blob SVG with HTML labels. Decode the
  // same self-contained SVG as a data image and propagate every failure.
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const width = image.naturalWidth * 2;
  const height = image.naturalHeight * 2;
  if (!width || !height || width > 32767 || height > 32767 || width * height > 64 * 1024 * 1024) {
    throw new Error("This diagram is too large for PNG. Export an SVG instead.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create a canvas for PNG export.");
  ctx.drawImage(image, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not create the PNG image.");
  downloadBlob(blob, `${filename}.png`);
}

export function downloadMermaidCode(code: string, filename: string) {
  const blob = new Blob([code], { type: "text/plain" });
  downloadBlob(blob, `${filename}.mmd`);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
