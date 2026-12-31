import html2canvas from "html2canvas";
import jsPDF from "jspdf";

const PDF_MARGIN_MM = 6;
const PDF_RENDER_WIDTH_PX = 1120;

export type TraceabilityPdfSlice = {
  sourceY: number;
  sourceHeight: number;
};

export function traceabilityPdfFileName(jobNo: string) {
  const safeJobNo = String(jobNo || "traceability")
    .trim()
    .replace(/[^a-z0-9._-]+/gi, "_")
    .replace(/^_+|_+$/g, "") || "traceability";
  return `Traceability_${safeJobNo}.pdf`;
}

export function calculateTraceabilityPdfSlices(
  canvasWidth: number,
  canvasHeight: number,
  pageWidthMm: number,
  pageHeightMm: number,
  /** Owner, 31-Dec-2026: allowed page-break positions (canvas px). A page ends at the last one that
   * fits, so a table block is never cut; with none fitting, the page is cut at its full height. */
  breakPoints: number[] = [],
): TraceabilityPdfSlice[] {
  if (!Number.isFinite(canvasWidth) || !Number.isFinite(canvasHeight) || canvasWidth <= 0 || canvasHeight <= 0) return [];
  if (!Number.isFinite(pageWidthMm) || !Number.isFinite(pageHeightMm) || pageWidthMm <= 0 || pageHeightMm <= 0) return [];

  const sourcePageHeight = Math.max(1, Math.floor((canvasWidth * pageHeightMm) / pageWidthMm));
  const slices: TraceabilityPdfSlice[] = [];
  const breaks = Array.from(new Set(breakPoints.map((y) => Math.round(y)))).filter((y) => y > 0 && y < canvasHeight).sort((a, b) => a - b);
  for (let sourceY = 0; sourceY < canvasHeight;) {
    let sourceHeight = Math.min(sourcePageHeight, canvasHeight - sourceY);
    if (sourceY + sourceHeight < canvasHeight) {
      const fit = breaks.filter((y) => y > sourceY + sourcePageHeight * 0.25 && y <= sourceY + sourcePageHeight).pop();
      if (fit) sourceHeight = fit - sourceY;
    }
    if (sourceHeight <= 0) break;
    slices.push({ sourceY, sourceHeight });
    sourceY += sourceHeight;
  }
  return slices;
}

function replaceWithText(element: Element, value: string) {
  const replacement = document.createElement("span");
  replacement.className = "traceability-pdf-static-value";
  replacement.textContent = value;
  element.replaceWith(replacement);
}

function prepareTraceabilityClone(source: HTMLElement) {
  const clone = source.cloneNode(true) as HTMLElement;
  clone.style.width = `${PDF_RENDER_WIDTH_PX}px`;
  clone.style.minWidth = `${PDF_RENDER_WIDTH_PX}px`;
  clone.style.maxWidth = "none";
  clone.style.height = "auto";
  clone.style.overflow = "visible";

  clone.querySelectorAll<HTMLElement>(
    ".traceability-header-toggles, .traceability-print-controls, .traceability-lot-results, .traceability-lot-search-icon, .traceability-lot-clear",
  ).forEach((element) => element.remove());

  clone.querySelectorAll<HTMLElement>(".traceability-lot-search").forEach((element) => {
    const input = element.querySelector<HTMLInputElement>("input");
    replaceWithText(element, input?.value || "—");
  });

  clone.querySelectorAll<HTMLAnchorElement>("a").forEach((element) => {
    // Owner, 31-Dec-2026: a link holding a picture (PDI photos) keeps the picture in the PDF.
    if (element.querySelector("img")) {
      const box = document.createElement("div");
      box.setAttribute("style", element.getAttribute("style") || "");
      while (element.firstChild) box.appendChild(element.firstChild);
      element.replaceWith(box);
      return;
    }
    replaceWithText(element, element.textContent?.trim() || "—");
  });
  clone.querySelectorAll<HTMLElement>("button, input, select, textarea").forEach((element) => element.remove());
  return clone;
}

async function waitForCloneResources(clone: HTMLElement) {
  if (typeof document.fonts?.ready?.then === "function") await document.fonts.ready;
  const images = Array.from(clone.querySelectorAll<HTMLImageElement>("img"));
  await Promise.all(images.map((image) => {
    if (image.complete) return Promise.resolve();
    return new Promise<void>((resolve) => {
      image.addEventListener("load", () => resolve(), { once: true });
      image.addEventListener("error", () => resolve(), { once: true });
    });
  }));
}

function createCanvasSlice(source: HTMLCanvasElement, slice: TraceabilityPdfSlice) {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = slice.sourceHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Unable to create a PDF canvas slice.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, slice.sourceY, source.width, slice.sourceHeight, 0, 0, source.width, slice.sourceHeight);
  return canvas;
}

export async function downloadTraceabilityPdf(element: HTMLElement, jobNo: string, mode: "download" | "print" = "download"): Promise<void> {
  const host = document.createElement("div");
  host.className = "traceability-pdf-render-root";
  host.style.cssText = [
    "position: fixed",
    "left: -100000px",
    "top: 0",
    `width: ${PDF_RENDER_WIDTH_PX}px`,
    "background: #fff",
    "z-index: -1",
    "pointer-events: none",
  ].join(";");
  const clone = prepareTraceabilityClone(element);
  host.appendChild(clone);
  document.body.appendChild(host);

  try {
    await waitForCloneResources(clone);
    const renderWidth = Math.max(PDF_RENDER_WIDTH_PX, clone.scrollWidth);
    const renderHeight = Math.max(1, clone.scrollHeight);
    const canvas = await html2canvas(clone, {
      backgroundColor: "#ffffff",
      height: renderHeight,
      logging: false,
      scale: 2,
      useCORS: true,
      width: renderWidth,
      windowHeight: renderHeight,
      windowWidth: renderWidth,
      scrollX: 0,
      scrollY: 0,
    });

    const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const pageWidth = pdf.internal.pageSize.getWidth() - (PDF_MARGIN_MM * 2);
    const pageHeight = pdf.internal.pageSize.getHeight() - (PDF_MARGIN_MM * 2);
    // Break only before a section, or before a label row that is not the first row of its section
    // (a section title stays with its first row, a label row with its value row).
    const scale = canvas.height / renderHeight;
    const top0 = clone.getBoundingClientRect().top;
    const breakPoints: number[] = [];
    clone.querySelectorAll<HTMLElement>(".traceability-section").forEach((section) => {
      breakPoints.push((section.getBoundingClientRect().top - top0) * scale);
      section.querySelectorAll<HTMLElement>(".traceability-label-row").forEach((row, i) => {
        if (i > 0) breakPoints.push((row.getBoundingClientRect().top - top0) * scale);
      });
    });
    const slices = calculateTraceabilityPdfSlices(canvas.width, canvas.height, pageWidth, pageHeight, breakPoints);
    if (!slices.length) throw new Error("The traceability sheet produced no printable content.");

    slices.forEach((slice, index) => {
      if (index > 0) pdf.addPage();
      const sliceCanvas = createCanvasSlice(canvas, slice);
      const imageHeight = (slice.sourceHeight * pageWidth) / canvas.width;
      pdf.addImage(sliceCanvas.toDataURL("image/png"), "PNG", PDF_MARGIN_MM, PDF_MARGIN_MM, pageWidth, imageHeight, undefined, "FAST");
    });
    if (mode === "print") {
      // Owner, 31-Dec-2026: Print button — the same PDF opened with the print dialog.
      pdf.autoPrint();
      const url = String(pdf.output("bloburl"));
      const win = window.open(url, "_blank");
      if (!win) pdf.save(traceabilityPdfFileName(jobNo));
    } else pdf.save(traceabilityPdfFileName(jobNo));
  } finally {
    host.remove();
  }
}
