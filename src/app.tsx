"use client";

import {pickSlogan} from "./slogans";
import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type {PDFDocumentProxy} from "pdfjs-dist";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  Grid2X2,
  Maximize,
  Minus,
  Plus,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import {adminUrl, isPublicSite, manifestUrl} from "./config";
import {groupSpreads, printedPages} from "./readerLayout";
import {issueKey, missingLabel, missingPages} from "./missingPages";
import {Checkbox} from "./checkbox";
import {AuthorSearch} from "./authorSearchView";
import {authorHref, linkedAuthor, showAuthorInAddress} from "./authorLink";
import {AdultBadge} from "./ageGate";
import {openPdf} from "./pdf";
import {go, onRoute, routeLinks} from "./navigation";
import {isPagerHash, pagerRouteOf} from "./pagerRoute";

// The «Пейджер» section is its own chunk: most visitors read issues and never open it.
const PagerSection = lazy(() => import("./pagerView"));

// Curator tools are split out and exist only in the admin build (__ADMIN__ is set by build.mjs):
// the public site never downloads them.
const curatorTools = () =>
  __ADMIN__ ? import("./curatorRecognition") : Promise.reject(new Error("Доступно только в админке."));
const CuratorAuthors = __ADMIN__
  ? lazy(() => import("./curatorAuthors").then((module) => ({default: module.CuratorAuthors})))
  : (_: {issues: Issue[]; onBack: () => void}) => null;
import {
  issues as staticIssues,
  issuePdfUrl,
  scanUrl,
  parseFilename,
  validateMetadata,
  yearMonthsLabel,
  isSpecial,
  issueLabel,
  issueShortLabel,
  type Issue,
} from "./metadata";
import {
  approveSubmission,
  loadSubmissionPdf,
  loadSubmissionQueue,
  rejectSubmission,
  sendSubmission,
  jsonRequest,
  type Submission,
} from "./ingestionClient";

type Screen =
  | {kind: "archive"}
  | {kind: "reader"; id: number | string; page?: number}
  | {kind: "upload"}
  | {kind: "authors"}
  | {kind: "pager"};
type Draft = {
  file: File;
  pdf: PDFDocumentProxy;
  thumbnails: string[];
  largePages: number[];
};
// 1996–2007 plus the 2025 special issue.
const years = [...Array.from({length: 12}, (_, i) => 1996 + i), 2025];
const logoByYear: Record<number, string> = {};
const logoForYear = (year: number) => logoByYear[year] ?? "/PilotBW.svg";
const yearRoute = (year: number) => `#year-${year}`;
const issueRoute = (issue: Issue) =>
  `#issue-${issue.year}-${issue.number}-${issue.serial}`;

const issueCountLabel = (count: number) => {
  if (count % 10 === 1 && count % 100 !== 11) return `${count} выпуск`;
  if (
    count % 10 >= 2 &&
    count % 10 <= 4 &&
    (count % 100 < 10 || count % 100 >= 20)
  )
    return `${count} выпуска`;
  return `${count} выпусков`;
};

// A different saying from a real cover on every visit, as each issue had its own.
function SloganStrip() {
  const [slogan] = useState(() => pickSlogan());
  return (
    <p className="slogan-strip" title={`С обложки ${slogan.issue}`}>
      {slogan.text}
    </p>
  );
}

function Brand({small = false, year = 2000}: {small?: boolean; year?: number}) {
  return (
    <span className={small ? "brand brand-small" : "brand"}>
      <img src={logoForYear(year)} alt="Первый Пилот" />
    </span>
  );
}

function PdfCanvas({
  pdf,
  page,
  width = 900,
  rotation = 0,
  hold = false,
  onSettled,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  width?: number;
  rotation?: number;
  // Wait: the sheet's scan is the same full image whatever the size, so a thumbnail drawn
  // first delays the page the reader came for.
  hold?: boolean;
  onSettled?: () => void; // drawn or failed
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(0.707);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => setNear(entry.isIntersecting),
      {rootMargin: "600px"},
    );
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    let task:
      | ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]>
      | undefined;
    setError("");
    const target = canvas.current;
    if (!target) return;
    // «Открываем страницу…» only over an empty sheet: on a zoom the old picture stays until the new one.
    setLoading(target.width === 0);
    if (!near || hold) {
      target.width = 0;
      target.height = 0;
      return;
    }
    const render = async () => {
      try {
        const sheet = await pdf.getPage(page);
        if (cancelled) return;
        const base = sheet.getViewport({
          scale: 1,
          rotation: (sheet.rotate + rotation) % 360,
        });
        const viewport = sheet.getViewport({
          scale:
            Math.min(width * (window.devicePixelRatio || 1), 3000) / base.width,
          rotation: (sheet.rotate + rotation) % 360,
        });
        setRatio(viewport.width / viewport.height);
        // A first drawing goes straight onto the canvas, visible as it comes. A redraw (a new zoom)
        // is made aside and swapped in whole: resizing the visible canvas would blank the old one.
        const redraw = target.width > 0;
        const drawing = redraw ? document.createElement("canvas") : target;
        drawing.width = viewport.width;
        drawing.height = viewport.height;
        task = sheet.render({canvas: drawing, viewport});
        await task.promise;
        if (cancelled) return;
        if (redraw) {
          target.width = drawing.width;
          target.height = drawing.height;
          target.getContext("2d")?.drawImage(drawing, 0, 0);
        }
        setLoading(false);
        onSettled?.();
      } catch (e) {
        if (!cancelled && (e as Error).name !== "RenderingCancelledException") {
          setError("Не удалось показать страницу. Выберите её ещё раз.");
          setLoading(false);
          onSettled?.();
        }
      }
    };
    void render();
    return () => {
      cancelled = true;
      task?.cancel();
    };
    // onSettled is left out: a new callback each render must not draw the page again.
  }, [pdf, page, width, rotation, near, hold]);
  return (
    <div
      ref={container}
      className="canvas-wrap"
      style={{width, aspectRatio: ratio}}
      aria-busy={loading}
    >
      {loading && (
        <div className="render-status" role="status">
          Открываем страницу…
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <canvas
        ref={canvas}
        aria-label={`Страница ${page}`}
        style={{width: "100%", height: "auto"}}
      />
    </div>
  );
}

const MIN_ZOOM = 50;
const MAX_ZOOM = 600;

// Turns a two-finger pinch inside the reader into a change of `zoom`, so pages
// are re-rendered at the new size instead of being blown up by the browser.
// While fingers move, the layer is only CSS-scaled as a preview.
function usePinchZoom(
  viewport: RefObject<HTMLDivElement>,
  layer: RefObject<HTMLDivElement>,
  zoom: number,
  setZoom: (zoom: number) => void,
) {
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  // The spot that was under the fingers: a fraction of the pinched page when
  // there is one (padding around pages does not scale), else scaled scroll.
  const anchor = useRef<{
    page: Element | null;
    u: number;
    v: number;
    x: number;
    y: number;
    fx: number;
    fy: number;
  } | null>(null);
  useLayoutEffect(() => {
    const element = viewport.current;
    const target = anchor.current;
    if (!element || !target) return;
    anchor.current = null;
    // The preview goes in the same frame the new zoom lays out, so no frame shows the old one.
    if (layer.current) {
      layer.current.style.transform = "";
      layer.current.style.transformOrigin = "";
    }
    if (target.page?.isConnected) {
      const box = element.getBoundingClientRect();
      const rect = target.page.getBoundingClientRect();
      element.scrollLeft +=
        rect.left + target.u * rect.width - box.left - target.fx;
      element.scrollTop +=
        rect.top + target.v * rect.height - box.top - target.fy;
    } else {
      element.scrollLeft = target.x - target.fx;
      element.scrollTop = target.y - target.fy;
    }
  }, [zoom, viewport, layer]);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    let gesture: {
      distance: number;
      scale: number;
      x: number;
      y: number;
      fx: number;
      fy: number;
      dx: number;
      dy: number;
    } | null = null;
    const measure = (touches: TouchList) => {
      const [a, b] = [touches[0], touches[1]];
      const rect = element.getBoundingClientRect();
      return {
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        fx: (a.clientX + b.clientX) / 2 - rect.left,
        fy: (a.clientY + b.clientY) / 2 - rect.top,
      };
    };
    const clampScale = (scale: number) =>
      Math.max(
        MIN_ZOOM / zoomRef.current,
        Math.min(MAX_ZOOM / zoomRef.current, scale),
      );
    const preview = (transform: string, origin = "") => {
      if (!layer.current) return;
      layer.current.style.transform = transform;
      layer.current.style.transformOrigin = origin;
    };
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      event.preventDefault();
      const start = measure(event.touches);
      gesture = {
        ...start,
        scale: 1,
        x: element.scrollLeft + start.fx,
        y: element.scrollTop + start.fy,
        dx: 0,
        dy: 0,
      };
      preview("", `${gesture.x}px ${gesture.y}px`);
    };
    const onMove = (event: TouchEvent) => {
      if (!gesture || event.touches.length !== 2) return;
      event.preventDefault();
      const now = measure(event.touches);
      gesture.scale = clampScale(now.distance / gesture.distance);
      gesture.dx = now.fx - gesture.fx;
      gesture.dy = now.fy - gesture.fy;
      preview(
        `translate(${gesture.dx}px, ${gesture.dy}px) scale(${gesture.scale})`,
        `${gesture.x}px ${gesture.y}px`,
      );
    };
    const onEnd = () => {
      if (!gesture) return;
      const {scale, x, y, fx, fy, dx, dy} = gesture;
      gesture = null;
      // Measured while the preview is still applied, so the anchor is what
      // the reader currently sees under their fingers.
      const box = element.getBoundingClientRect();
      const [px, py] = [box.left + fx + dx, box.top + fy + dy];
      const page = document.elementFromPoint(px, py)?.closest(".canvas-wrap");
      const rect = page?.getBoundingClientRect();
      const next = Math.round(zoomRef.current * scale);
      // Unchanged: drop the preview now; else the layout effect drops it with the new zoom.
      if (next === zoomRef.current) return preview("");
      const ratio = next / zoomRef.current;
      anchor.current = {
        page: page ?? null,
        u: rect ? (px - rect.left) / rect.width : 0,
        v: rect ? (py - rect.top) / rect.height : 0,
        x: x * ratio,
        y: y * ratio,
        fx: fx + dx,
        fy: fy + dy,
      };
      setZoom(next);
    };
    // Ctrl/⌘ + wheel zooms like the pinch, around the cursor; a Mac trackpad pinch arrives as the
    // same ctrl+wheel. A plain wheel still scrolls: in «Лента» it is how one turns the pages. The
    // preview follows each tick and the zoom is set once the wheel rests.
    let rest: number | undefined;
    // On a single sheet the preview shows the page where it will settle: centred while it fits the
    // window, around the cursor once wider, never past the scroll edges. Zooming around the cursor
    // alone would slide the page back to the centre (or the edge) when the zoom is set.
    let sheet: {
      page: Element;
      rect: DOMRect;
      origin: string;
      u: number;
      v: number;
      cx: number;
      cy: number;
      top: number;
      sides: number;
      bottom: number;
      scale: number;
    } | null = null;
    const settled = () => {
      const box = element.getBoundingClientRect();
      const s = sheet!;
      const [width, height] = [s.rect.width * s.scale, s.rect.height * s.scale];
      const [cw, ch] = [element.clientWidth, element.clientHeight];
      const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
      const left = width + 2 * s.sides <= cw
        ? box.left + (cw - width) / 2
        : clamp(s.cx - s.u * width, box.left + cw - s.sides - width, box.left + s.sides);
      const top = s.top + height + s.bottom <= ch
        ? box.top + s.top
        : clamp(s.cy - s.v * height, box.top + ch - s.bottom - height, box.top + s.top);
      return {left, top, box};
    };
    const settleSheet = () => {
      const s = sheet!;
      const next = Math.round(zoomRef.current * s.scale);
      // Where the page settles at the rounded zoom, measured before the gesture is let go.
      s.scale = next / zoomRef.current;
      const {left, top, box} = settled();
      sheet = null;
      if (next === zoomRef.current) return preview("");
      anchor.current = {page: s.page, u: 0, v: 0, x: 0, y: 0, fx: left - box.left, fy: top - box.top};
      setZoom(next);
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = Math.max(-120, Math.min(120, event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY));
      // The single sheet, even with the cursor on the grey around it.
      const page = sheet?.page ?? element.querySelector(".sheet-inner .canvas-wrap");
      if (page && !gesture) {
        if (!sheet) {
          const box = element.getBoundingClientRect();
          const rect = page.getBoundingClientRect();
          const inner = getComputedStyle(page.parentElement!);
          const layerRect = layer.current!.getBoundingClientRect();
          sheet = {
            page,
            rect,
            origin: `${rect.left - layerRect.left}px ${rect.top - layerRect.top}px`,
            // Off the sheet, its nearest edge stays put.
            u: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
            v: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
            cx: Math.min(rect.right, Math.max(rect.left, event.clientX)),
            cy: Math.min(rect.bottom, Math.max(rect.top, event.clientY)),
            top: rect.top - box.top + element.scrollTop,
            sides: parseFloat(inner.paddingLeft) || 0,
            bottom: parseFloat(inner.paddingBottom) || 0,
            scale: 1,
          };
        }
        sheet.scale = clampScale(sheet.scale * Math.pow(1.0019, -delta));
        const {left, top} = settled();
        let [dx, dy] = [left - sheet.rect.left, top - sheet.rect.top];
        // A shrinking preview shrinks the scrollable area too and the browser pulls the scroll back,
        // moving the sheet: measure where it landed and make up the difference.
        for (let pass = 0; pass < 3; pass++) {
          preview(`translate(${dx}px, ${dy}px) scale(${sheet.scale})`, sheet.origin);
          const landed = sheet.page.getBoundingClientRect();
          if (Math.abs(left - landed.left) < 0.5 && Math.abs(top - landed.top) < 0.5) break;
          dx += left - landed.left;
          dy += top - landed.top;
        }
        window.clearTimeout(rest);
        rest = window.setTimeout(settleSheet, 250);
        return;
      }
      if (!gesture) {
        const rect = element.getBoundingClientRect();
        const [fx, fy] = [event.clientX - rect.left, event.clientY - rect.top];
        gesture = {distance: 0, scale: 1, x: element.scrollLeft + fx, y: element.scrollTop + fy, fx, fy, dx: 0, dy: 0};
      }
      // A mouse notch is ~100 px, a trackpad pinch step a few: about ×1.2 a notch, smooth on a pad.
      gesture.scale = clampScale(gesture.scale * Math.pow(1.0019, -delta));
      preview(`scale(${gesture.scale})`, `${gesture.x}px ${gesture.y}px`);
      window.clearTimeout(rest);
      rest = window.setTimeout(onEnd, 250);
    };
    // Older iOS Safari zooms the whole page on its own gesture events.
    const blockGesture = (event: Event) => event.preventDefault();
    element.addEventListener("wheel", onWheel, {passive: false});
    element.addEventListener("touchstart", onStart, {passive: false});
    element.addEventListener("touchmove", onMove, {passive: false});
    element.addEventListener("touchend", onEnd);
    element.addEventListener("touchcancel", onEnd);
    element.addEventListener("gesturestart", blockGesture);
    return () => {
      window.clearTimeout(rest);
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchstart", onStart);
      element.removeEventListener("touchmove", onMove);
      element.removeEventListener("touchend", onEnd);
      element.removeEventListener("touchcancel", onEnd);
      element.removeEventListener("gesturestart", blockGesture);
    };
  }, [viewport, layer, setZoom]);
}

function dataUrlToBlob(value: string) {
  const [header, data] = value.split(",", 2);
  const bytes = Uint8Array.from(atob(data), (character) =>
    character.charCodeAt(0),
  );
  return new Blob([bytes], {
    type: header.match(/data:([^;]+)/)?.[1] ?? "image/jpeg",
  });
}


function Reader({
  issue,
  onBack,
  initialPage = 1,
}: {
  issue: Issue;
  onBack: () => void;
  initialPage?: number;
}) {
  const initialSheet = Math.max(1, Math.min(issue.pages, initialPage));
  const [page, setPage] = useState(initialSheet);
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [showPages, setShowPages] = useState(true);
  const [viewMode, setViewMode] = useState<"sheet" | "continuous" | "spreads">(
    "sheet",
  );
  const [largePages, setLargePages] = useState<number[]>([]);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  // Thumbnails wait for the open sheet, so the linked page comes first.
  const [sheetShown, setSheetShown] = useState(false);
  const thumbnails = useRef<HTMLElement>(null);
  const [pdfError, setPdfError] = useState(false);
  const [baseWidth, setBaseWidth] = useState(740);
  const viewport = useRef<HTMLDivElement>(null);
  const pinchLayer = useRef<HTMLDivElement>(null);
  usePinchZoom(viewport, pinchLayer, zoom, setZoom);
  const pageNodes = useRef<Record<number, HTMLElement | null>>({});
  // Printed pages the scan lacks: the numbering jumps over them and the reader names the gap.
  const missing = useMemo(() => missingPages(issueKey(issue)), [issue]);
  const numbering = useMemo(
    () => printedPages(issue.pages, largePages, missing),
    [issue.pages, largePages, missing],
  );
  const goPage = useCallback(
    (next: number) => {
      const target = Math.max(1, Math.min(issue.pages, next));
      setPage(target);
      setRotation(0);
      window.history.replaceState(
        null,
        "",
        `${issueRoute(issue)}-p${numbering.first(target)}`,
      );
      if (viewMode === "sheet") viewport.current?.scrollTo(0, 0);
      else
        requestAnimationFrame(() =>
          pageNodes.current[target]?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          }),
        );
    },
    [issue, viewMode, numbering],
  );
  const spreadGroups = groupSpreads(issue.pages, largePages, missing);
  const pageCaption = (sheet: number) =>
    `${largePages.includes(sheet) ? "Страницы" : "Страница"} ${numbering.label(sheet)}`;
  useEffect(() => {
    let disposed = false;
    let document: PDFDocumentProxy | undefined;
    void openPdf(issuePdfUrl(issue))
      .then(async (result) => {
        document = result;
        if (disposed) void result.destroy();
        else {
          // All sheet sizes at once: asked one by one, each waited for its own range request,
          // and a link deep into an issue took seconds.
          const areas = await Promise.all(
            Array.from({length: result.numPages}, (_, index) =>
              result.getPage(index + 1).then((sheet) => {
                const viewport = sheet.getViewport({scale: 1});
                return viewport.width * viewport.height;
              }),
            ),
          );
          if (disposed) return;
          const sorted = [...areas].sort((a, b) => a - b);
          const typical = sorted[Math.floor(sorted.length / 2)] || 0;
          const detected = areas.flatMap((area, index) =>
            area > typical * 1.3 ? [index + 1] : [],
          );
          setLargePages(detected);
          // Links name printed pages, so move to the sheet that holds the linked page.
          const linked = printedPages(result.numPages, detected, missing).sheetFor(
            initialPage,
          );
          setPage((current) => (current === initialSheet ? linked : current));
          // Drawing starts only now, on the linked sheet: no image of a neighbour is fetched first.
          setPdf(result);
        }
      })
      .catch(() => {
        if (!disposed) setPdfError(true);
      });
    return () => {
      disposed = true;
      void document?.destroy();
    };
  }, [issue.id]);
  // The open page's thumbnail in view: its neighbours are drawn, not the cover and pages 2–7.
  useEffect(() => {
    const list = thumbnails.current;
    const selected = list?.querySelector<HTMLElement>(".thumbnail.selected");
    if (!list || !selected) return;
    const top = selected.offsetTop - list.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;
    list.scrollTo({top: Math.max(0, top)});
  }, [page, pdf]);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setBaseWidth(Math.max(240, Math.min(920, element.clientWidth - 48))),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        goPage(page + 1);
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPage(page - 1);
      }
      if (event.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, goPage, onBack]);
  return (
    <main className="reader">
      <header className="reader-header">
        <button className="text-button" onClick={onBack}>
          <ArrowLeft size={19} />
          <span>К выпускам</span>
        </button>
        <div className="reader-title">
          <b>
            {isSpecial(issue) ? issueLabel(issue) : <>№ {issue.number} <span>({issue.serial})</span></>}
          </b>
          <span>{issue.dateLabel}</span>
          <AdultBadge />
        </div>
        <a
          className="text-button download"
          href={issuePdfUrl(issue)}
          download={issue.filename}
        >
          <Download size={18} />
          <span>Скачать PDF</span>
        </a>
      </header>
      <div className="reader-toolbar">
        <button
          className={`tool-button ${showPages ? "pressed" : ""}`}
          aria-label="Показать миниатюры страниц"
          aria-pressed={showPages}
          onClick={() => setShowPages(!showPages)}
        >
          <Grid2X2 size={18} />
        </button>
        <div className="page-control">
          <button
            className="tool-button"
            aria-label="Предыдущая страница"
            disabled={page === 1}
            onClick={() => goPage(page - 1)}
          >
            <ChevronLeft size={20} />
          </button>
          <label>
            Страница{" "}
            <input
              aria-label="Номер страницы"
              type="number"
              min={1}
              max={numbering.total}
              value={numbering.first(page)}
              onChange={(e) => {
                if (e.target.value)
                  goPage(numbering.sheetFor(Number(e.target.value)));
              }}
            />{" "}
            из {numbering.total}
          </label>
          <button
            className="tool-button"
            aria-label="Следующая страница"
            disabled={page === issue.pages}
            onClick={() => goPage(page + 1)}
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <span className="toolbar-rule" />
        <div className="zoom-control">
          <button
            className="tool-button"
            aria-label="Уменьшить"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => setZoom((v) => Math.max(MIN_ZOOM, v - 25))}
          >
            <Minus size={18} />
          </button>
          <output aria-label="Масштаб">{zoom}%</output>
          <button
            className="tool-button"
            aria-label="Увеличить"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => setZoom((v) => Math.min(MAX_ZOOM, v + 25))}
          >
            <Plus size={18} />
          </button>
        </div>
        <button
          className="tool-button"
          aria-label="По ширине"
          title="По ширине"
          onClick={() => {
            setZoom(100);
            setRotation(0);
          }}
        >
          <Maximize size={18} />
        </button>
        <button
          className="tool-button"
          aria-label="Повернуть страницу"
          title="Повернуть страницу"
          onClick={() => setRotation((v) => (v + 90) % 360)}
        >
          <RotateCw size={18} />
        </button>
        <div className="view-mode" role="group" aria-label="Режим просмотра">
          <button
            className={viewMode === "sheet" ? "active" : ""}
            onClick={() => setViewMode("sheet")}
          >
            Страница
          </button>
          <button
            className={viewMode === "continuous" ? "active" : ""}
            onClick={() => setViewMode("continuous")}
          >
            Лента
          </button>
          <button
            className={viewMode === "spreads" ? "active" : ""}
            onClick={() => setViewMode("spreads")}
          >
            Развороты
          </button>
        </div>
      </div>
      <div className="reader-body">
        {showPages && (
          <nav className="thumbnails" aria-label="Страницы выпуска" ref={thumbnails}>
            {Array.from({length: issue.pages}, (_, i) => i + 1).map((n) => (
              <Fragment key={n}>
              {numbering.gapBefore(n).length > 0 && (
                <p className="page-gap">
                  {numbering.gapBefore(n).length > 1 ? "Нет страниц" : "Нет страницы"}{" "}
                  {missingLabel(numbering.gapBefore(n))}
                </p>
              )}
              <button
                className={`thumbnail ${page === n ? "selected" : ""}`}
                aria-current={page === n ? "page" : undefined}
                onClick={() => goPage(n)}
              >
                {pdf ? (
                  <PdfCanvas pdf={pdf} page={n} width={110} hold={viewMode === "sheet" && !sheetShown} />
                ) : (
                  <span className="page-placeholder">{numbering.label(n)}</span>
                )}
                <span>{n === 1 ? "1 · Обложка" : pageCaption(n)}</span>
              </button>
              </Fragment>
            ))}
          </nav>
        )}
        <div className={`sheet-viewport view-${viewMode}`} ref={viewport}>
          <div className="pinch-layer" ref={pinchLayer}>
          {viewMode === "sheet" && (
            <>
              <div className="sheet-info" role="status">
                {page === 1 ? "Обложка" : pageCaption(page)}
                <span>Исходный PDF</span>
              </div>
              <div
                className="sheet-inner"
                style={{minWidth: (baseWidth * zoom) / 100 + 48}}
              >
                {pdf ? (
                  <PdfCanvas
                    pdf={pdf}
                    page={page}
                    width={(baseWidth * zoom) / 100}
                    rotation={rotation}
                    onSettled={() => setSheetShown(true)}
                  />
                ) : (
                  <p className="pdf-loading">Открываем PDF…</p>
                )}
              </div>
            </>
          )}
          {viewMode === "continuous" && (
            <div className="continuous-pages">
              {Array.from({length: issue.pages}, (_, index) => index + 1).map(
                (number) => (
                  <figure
                    ref={(node) => {
                      pageNodes.current[number] = node;
                    }}
                    className={largePages.includes(number) ? "large-page" : ""}
                    key={number}
                  >
                    <figcaption>
                      {pageCaption(number)}
                    </figcaption>
                    {pdf ? (
                      <PdfCanvas
                        pdf={pdf}
                        page={number}
                        width={(baseWidth * zoom) / 100}
                      />
                    ) : (
                      <p className="pdf-loading">Открываем PDF…</p>
                    )}
                  </figure>
                ),
              )}
            </div>
          )}
          {viewMode === "spreads" && (
            <div className="spread-pages">
              {spreadGroups.map((pages) => (
                <div
                  ref={(node) => {
                    pages.forEach((number) => {
                      pageNodes.current[number] = node;
                    });
                  }}
                  className={`spread ${pages.length === 1 ? "single" : ""} ${pages.length === 1 && largePages.includes(pages[0]) ? "large" : ""}`}
                  key={pages[0]}
                >
                  {pages.map((sheet) =>
                    pdf ? (
                      <PdfCanvas
                        key={sheet}
                        pdf={pdf}
                        page={sheet}
                        width={
                          (baseWidth * zoom) /
                          (pages.length === 1 && largePages.includes(pages[0])
                            ? 100
                            : 200)
                        }
                      />
                    ) : (
                      <p key={sheet} className="pdf-loading">
                        Открываем PDF…
                      </p>
                    ),
                  )}
                </div>
              ))}
            </div>
          )}
          {pdfError && (
            <p className="reader-note" role="status">
              Не удалось открыть PDF. Попробуйте обновить страницу или скачать
              файл.
            </p>
          )}
          </div>
        </div>
      </div>
      <footer className="reader-footer">
        <span>
          {issue.pages} страниц в PDF.
          {missing.length > 0 &&
            ` ${missing.length > 1 ? "Страниц" : "Страницы"} ${missingLabel(missing)} в скане нет: этот экземпляр неполный.`}
        </span>
        <span>
          ← → листать
          <span className="shortcut">{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"} + колёсико — масштаб</span>
          <span className="shortcut">Esc закрыть</span>
        </span>
      </footer>
    </main>
  );
}

function Upload({onBack}: {onBack: () => void}) {
  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const [metadata, setMetadata] = useState({date: "", number: "", serial: ""});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [page, setPage] = useState(1);
  const [confirmed, setConfirmed] = useState(false);
  const [done, setDone] = useState(false);
  const [sending, setSending] = useState(false);
  const [submissionMessage, setSubmissionMessage] = useState("");
  const [queue, setQueue] = useState<Submission[] | null>(null);
  // Who is signed in through Cloudflare Access: the page then shows the address instead of
  // «Войти», and a curator gets the queue at once. «role=curator» in the address (left by the
  // login page) only shows the curator tools before the answer arrives.
  const [signedIn, setSignedIn] = useState<string | null>(null);
  const [isCurator, setIsCurator] = useState(() =>
    window.location.hash.includes("role=curator"),
  );
  const [queueError, setQueueError] = useState("");
  const [recognition, setRecognition] = useState("");
  const [moderating, setModerating] = useState<string | null>(null);
  // Approval is instant; byline recognition runs here in the background, one issue at a time.
  const [recognitionQueue, setRecognitionQueue] = useState<Submission[]>([]);
  const [recognizing, setRecognizing] = useState<Submission | null>(null);
  const [recognitionLog, setRecognitionLog] = useState<string[]>([]);
  const [preview, setPreview] = useState<{
    item: Submission;
    pdf: PDFDocumentProxy;
    thumbnails: string[];
  } | null>(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current++;
      void draftRef.current?.pdf.destroy();
    },
    [],
  );
  const loadFile = async (file: File) => {
    const current = ++run.current;
    setError("");
    setDone(false);
    setConfirmed(false);
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError(
        "Выберите файл PDF. Изображения и другие файлы сюда не подходят.",
      );
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      setError("Файл больше 50 МБ. Выберите PDF меньшего размера.");
      return;
    }
    if (!file.size) {
      setError("Этот файл пустой. Выберите другой PDF.");
      return;
    }
    setBusy("Открываем PDF…");
    let pdf: PDFDocumentProxy | undefined;
    try {
      pdf = await openPdf(await file.arrayBuffer());
      if (current !== run.current) {
        void pdf.destroy();
        return;
      }
      if (pdf.numPages > 100) throw new Error("too-many-pages");
      const thumbnails: string[] = [];
      const dimensions: number[] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        if (current !== run.current) {
          void pdf.destroy();
          return;
        }
        setBusy(`Готовим страницы: ${n} из ${pdf.numPages}`);
        const sheet = await pdf.getPage(n);
        const base = sheet.getViewport({scale: 1});
        dimensions.push(base.width * base.height);
        const viewport = sheet.getViewport({scale: 350 / base.width});
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await sheet.render({canvas, viewport}).promise;
        thumbnails.push(canvas.toDataURL("image/jpeg", 0.82));
        canvas.width = 0;
        canvas.height = 0;
      }
      if (current !== run.current) {
        void pdf.destroy();
        return;
      }
      const typical = [...dimensions].sort((a, b) => a - b)[
        Math.floor(dimensions.length / 2)
      ];
      const next = {
        file,
        pdf,
        thumbnails,
        largePages: dimensions.flatMap((size, index) =>
          size > typical * 1.3 ? [index + 1] : [],
        ),
      };
      void draftRef.current?.pdf.destroy();
      draftRef.current = next;
      setDraft(next);
      setMetadata(parseFilename(file.name));
      setPage(1);
      setStep(2);
    } catch (e) {
      void pdf?.destroy();
      if (current === run.current)
        setError(
          (e as Error).message === "too-many-pages"
            ? "Можно проверить PDF до 100 страниц."
            : "Не удалось открыть PDF. Проверьте, что файл не повреждён и не защищён паролем, или выберите другой.",
        );
    } finally {
      if (current === run.current) setBusy("");
    }
  };
  const loadExample = async () => {
    setError("");
    setBusy("Открываем первый выпуск…");
    try {
      const result = await fetch(issuePdfUrl(staticIssues[0]));
      if (!result.ok) throw new Error("download");
      await loadFile(
        new File([await result.blob()], staticIssues[0].filename, {
          type: "application/pdf",
        }),
      );
    } catch {
      setBusy("");
      setError("Пример не загрузился. Выберите PDF с вашего устройства.");
    }
  };
  const duplicate = staticIssues.find(
    (issue) =>
      issue.date === metadata.date &&
      Number(issue.number) === Number(metadata.number),
  );
  const submitForReview = async () => {
    if (!draft) return;
    setSending(true);
    setSubmissionMessage("");
    try {
      await sendSubmission(
        draft.file,
        {
          year: Number(metadata.date.slice(0, 4)),
          number: metadata.number,
          serial: metadata.serial,
          date: metadata.date,
          dateLabel: new Date(`${metadata.date}T12:00:00`).toLocaleDateString(
            "ru-RU",
            {day: "numeric", month: "long", year: "numeric"},
          ),
          pages: draft.pdf.numPages,
        },
        draft.thumbnails[0] ? dataUrlToBlob(draft.thumbnails[0]) : undefined,
      );
      setSubmissionMessage(
        "Заявка отправлена куратору. Выпуск появится в архиве после проверки.",
      );
      setDone(true);
      if (isCurator)
        void loadSubmissionQueue()
          .then((result) => setQueue(result.submissions))
          .catch(() => undefined);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSending(false);
    }
  };
  const refreshQueue = () => {
    void loadSubmissionQueue()
      .then((result) => {
        setQueue(result.submissions);
        setQueueError("");
      })
      .catch((error) => setQueueError(error.message));
  };
  useEffect(() => {
    if (!__ADMIN__ || isPublicSite()) return;
    void jsonRequest<{email: string | null; role: string | null}>("/api/admin/whoami")
      .then((me) => {
        setSignedIn(me.email);
        setIsCurator(me.role === "curator");
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (isCurator) refreshQueue();
  }, [isCurator]);
  const openPreview = async (item: Submission) => {
    setPreviewBusy(true);
    setPreviewError("");
    setPreview(null);
    try {
      const pdf = await openPdf(await loadSubmissionPdf(item.id));
      const thumbnails: string[] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const sheet = await pdf.getPage(n);
        const base = sheet.getViewport({scale: 1});
        const viewport = sheet.getViewport({scale: 180 / base.width});
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await sheet.render({canvas, viewport}).promise;
        thumbnails.push(canvas.toDataURL("image/jpeg", 0.8));
        canvas.width = 0;
        canvas.height = 0;
      }
      setPreview({item, pdf, thumbnails});
      setPreviewPage(1);
    } catch (error) {
      setPreviewError((error as Error).message);
    } finally {
      setPreviewBusy(false);
    }
  };
  const closePreview = () => {
    void preview?.pdf.destroy();
    setPreview(null);
  };
  const enqueueRecognition = (item: Submission) =>
    setRecognitionQueue((jobs) =>
      jobs.some((job) => job.id === item.id) || recognizing?.id === item.id ? jobs : [...jobs, item],
    );
  useEffect(() => {
    if (recognizing || recognitionQueue.length === 0) return;
    const [next, ...rest] = recognitionQueue;
    setRecognitionQueue(rest);
    setRecognizing(next);
    void curatorTools()
      .then((tools) => tools.retryRecognition(next, {progress: setRecognition, error: setQueueError}))
      .then((message) => setRecognitionLog((log) => [message, ...log]))
      .catch((error: Error) => setRecognitionLog((log) => [`${issueShortLabel(next)}: ${error.message}`, ...log]))
      .finally(() => {
        setRecognizing(null);
        setRecognition("");
      });
  }, [recognizing, recognitionQueue]);
  // Closing the tab would stop recognition halfway; ask first.
  useEffect(() => {
    if (!recognizing && recognitionQueue.length === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [recognizing, recognitionQueue]);
  const approve = async (item: Submission) => {
    await approveSubmission(item.id);
    enqueueRecognition(item);
  };
  const moderate = async (item: Submission, action: "approve" | "reject") => {
    setModerating(item.id);
    setQueueError("");
    try {
      if (action === "approve") await approve(item);
      else
        await rejectSubmission(
          item.id,
          window.prompt("Причина отклонения") ?? "Нужно уточнить данные выпуска.",
        );
    } catch (error) {
      setQueueError((error as Error).message);
    } finally {
      setModerating(null);
      refreshQueue();
    }
  };
  const approveAll = async () => {
    const pending = (queue ?? []).filter((item) => item.status === "pending");
    setQueueError("");
    for (const item of pending) {
      setModerating(item.id);
      try {
        await approve(item);
      } catch (error) {
        setQueueError(`${issueShortLabel(item)}: ${(error as Error).message}`);
      }
    }
    setModerating(null);
    refreshQueue();
  };
  return (
    <main id="main" className="upload-page shell">
      <button className="text-button back-link" onClick={onBack}>
        <ArrowLeft size={18} />К архиву
      </button>
      <div className="upload-heading">
        <div>
          <p className="eyebrow">Пополняем архив вместе</p>
          <h1>Добавить выпуск</h1>
        </div>
      </div>
      <p className="upload-intro">
        {signedIn ? "Выберите" : "Войдите перед отправкой, затем выберите"} PDF,
        сверьте обложку и проверьте страницы. После отправки файл попадёт
        куратору на проверку.
      </p>
      <div className="button-row access-actions">
        {signedIn ? (
          <p className="signed-in">
            Вы вошли как <strong>{signedIn}</strong>
            {isCurator && " · куратор"}
          </p>
        ) : (
          <a className="outline-button" href="/api/admin/login?return=%2F%23add">
            Войти
          </a>
        )}
        {isCurator && (
          <button
            className="outline-button"
            type="button"
            onClick={refreshQueue}
          >
            Обновить очередь
          </button>
        )}
      </div>
      {/* Until the queue loads, its section (which also shows queueError) is not rendered. */}
      {!queue && queueError && (
        <p className="form-error" role="alert">
          Очередь не загрузилась: {queueError}
        </p>
      )}
      {preview && (
        <section
          className="review-step submission-preview"
          aria-labelledby="submission-preview-title"
        >
          <div className="review-topline">
            <div>
              <span className="black-label">Предпросмотр заявки</span>
              <h2 id="submission-preview-title">
                {issueLabel(preview.item)} ·{" "}
                {preview.item.year}
              </h2>
              <p>{preview.item.filename}</p>
            </div>
            <button
              className="text-button"
              type="button"
              onClick={closePreview}
            >
              Закрыть
            </button>
          </div>
          <div className="review-workspace">
            <nav
              className="review-thumbnails"
              aria-label="Страницы PDF заявки"
            >
              {preview.thumbnails.map((src, index) => (
                <button
                  key={index}
                  className={`thumbnail ${previewPage === index + 1 ? "selected" : ""}`}
                  onClick={() => setPreviewPage(index + 1)}
                  aria-label={`Открыть страницу ${index + 1}`}
                >
                  <img src={src} alt="" />
                  <span>{index + 1}</span>
                </button>
              ))}
            </nav>
            <div className="review-canvas">
              <PdfCanvas pdf={preview.pdf} page={previewPage} width={700} />
            </div>
          </div>
          <div className="review-pagination">
            <button
              className="outline-button"
              disabled={previewPage <= 1}
              onClick={() => setPreviewPage((v) => v - 1)}
            >
              Предыдущий
            </button>
            <span>
              Страница {previewPage} из {preview.pdf.numPages}
            </span>
            <button
              className="outline-button"
              disabled={previewPage >= preview.pdf.numPages}
              onClick={() => setPreviewPage((v) => v + 1)}
            >
              Следующий
            </button>
          </div>
        </section>
      )}
      {previewBusy && (
        <div className="loading-message" role="status">
          <span className="loading-dot" />
          Готовим предпросмотр…
        </div>
      )}
      {previewError && (
        <div className="form-error" role="alert">
          {previewError}
        </div>
      )}
      {queue && (
        <section className="submission-queue" aria-labelledby="queue-title">
          <span className="black-label">Только для кураторов</span>
          <h2 id="queue-title">Очередь заявок</h2>
          {queueError && (
            <p className="form-error" role="alert">
              {queueError}
            </p>
          )}
          {__ADMIN__ && (queue ?? []).some((item) => item.status === "pending") && (
            <button
              className="primary-button approve-all"
              type="button"
              disabled={moderating !== null}
              onClick={() => void approveAll()}
            >
              Одобрить все ({(queue ?? []).filter((item) => item.status === "pending").length})
            </button>
          )}
          {recognizing && (
            <p className="curator-message" role="status">
              {recognition || `Готовим ${isSpecial(recognizing) ? "спецвыпуск" : `№ ${recognizing.number}`} к распознаванию…`}
              {recognitionQueue.length > 0 && ` · в очереди ещё ${recognitionQueue.length}`}
            </p>
          )}
          {recognitionLog.length > 0 && (
            <ul className="recognition-log">
              {recognitionLog.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          )}
          {queue.length === 0 ? (
            <p>Новых заявок нет.</p>
          ) : (
            <div className="queue-list">
              {queue.map((item) => (
                <article className="queue-item" key={item.id}>
                  <div className="queue-item-main">
                    <strong>
                      {issueLabel(item)} · {item.year}
                    </strong>
                    <span>{item.dateLabel}</span>
                    <span>{item.pages} страниц</span>
                  </div>
                  <div className="queue-item-file">
                    <strong>{item.filename}</strong>
                    <span
                      className={`queue-status queue-status-${item.status}`}
                    >
                      {item.status === "pending"
                        ? "На проверке"
                        : item.status === "approved"
                          ? "Одобрено"
                          : item.status === "rejected"
                            ? "Отклонено"
                            : item.status}
                    </span>
                  </div>
                  <div className="queue-item-actions">
                    <button
                      className="outline-button"
                      type="button"
                      onClick={() => void openPreview(item)}
                    >
                      Предпросмотр
                    </button>
                    {__ADMIN__ && item.status === "approved" && (
                      <button
                        className="outline-button"
                        type="button"
                        disabled={recognizing?.id === item.id || recognitionQueue.some((job) => job.id === item.id)}
                        onClick={() => enqueueRecognition(item)}
                      >
                        Распознать подписи
                      </button>
                    )}
                    {item.status === "pending" && (
                      <>
                        <button
                          className="primary-button"
                          type="button"
                          disabled={moderating !== null}
                          onClick={() => void moderate(item, "approve")}
                        >
                          Одобрить
                        </button>
                        <button
                          className="text-button"
                          type="button"
                          disabled={moderating !== null}
                          onClick={() => void moderate(item, "reject")}
                        >
                          Отклонить
                        </button>
                      </>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
      <ol className="steps" aria-label="Шаги добавления">
        {["Выбрать PDF", "Проверить данные", "Посмотреть страницы"].map(
          (title, i) => (
            <li
              key={title}
              className={
                step === i + 1
                  ? "active"
                  : step > i + 1 || done
                    ? "complete"
                    : ""
              }
              aria-current={step === i + 1 ? "step" : undefined}
            >
              <span>{step > i + 1 || done ? <Check size={16} /> : i + 1}</span>
              {title}
            </li>
          ),
        )}
      </ol>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {busy && (
        <div className="loading-message" role="status">
          <span className="loading-dot" />
          {busy}
        </div>
      )}
      {done && draft ? (
        <section className="completion" aria-live="polite">
          <div className="completion-symbol">
            <Check size={38} />
          </div>
          <h2>Заявка отправлена</h2>
          <p>
            № {metadata.number}
            {metadata.serial && ` (${metadata.serial})`} от{" "}
            {new Date(`${metadata.date}T12:00:00`).toLocaleDateString("ru-RU")}.
            Страниц: {draft.pdf.numPages}.
          </p>
          <p>
            {submissionMessage ||
              "Выпуск передан куратору. До проверки он не появится в публичном архиве."}
          </p>
          <div className="button-row">
            <button className="primary-button" onClick={onBack}>
              Вернуться к архиву
              <ArrowRight size={18} />
            </button>
            <button
              className="outline-button"
              onClick={() => {
                setDone(false);
                setStep(3);
              }}
            >
              Посмотреть ещё раз
            </button>
          </div>
        </section>
      ) : (
        <>
          {step === 1 && (
            <section className="upload-start">
              <div
                className={`dropzone ${dragging ? "dragging" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!busy) setDragging(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node))
                    setDragging(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  if (busy) return;
                  if (e.dataTransfer.files.length !== 1) {
                    setError("Добавляйте по одному PDF за раз.");
                    return;
                  }
                  void loadFile(e.dataTransfer.files[0]);
                }}
              >
                <FileUp size={42} strokeWidth={1.3} />
                <h2>Перетащите PDF сюда</h2>
                <p>или выберите его на вашем устройстве</p>
                <button
                  className="primary-button"
                  disabled={!!busy}
                  onClick={() => input.current?.click()}
                >
                  Выбрать PDF
                  <Plus size={18} />
                </button>
                <span className="muted">Один файл, до 50 МБ</span>
                <input
                  ref={input}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="visually-hidden"
                  tabIndex={-1}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void loadFile(file);
                  }}
                />
              </div>
              <aside className="upload-help">
                <span className="black-label">Под рукой</span>
                <h3>Весь выпуск одним файлом</h3>
                <p>Подойдёт PDF со сканами или исходный PDF из редакции.</p>
                <p>Большие страницы оставьте в исходном размере.</p>
                <div className="try-example">
                  <h3>Сначала попробовать?</h3>
                  <p>Пройдите шаги на выпуске от 5 января 2000 года.</p>
                  <button
                    className="underlined-button"
                    disabled={!!busy}
                    onClick={() => void loadExample()}
                  >
                    Открыть пример
                    <ArrowRight size={16} />
                  </button>
                </div>
              </aside>
            </section>
          )}
          {step === 2 && draft && (
            <section className="metadata-step">
              <div className="cover-check">
                <img
                  src={draft.thumbnails[0]}
                  alt="Первая страница добавленного PDF для проверки даты и номера"
                />
                <span>Обложка загруженного файла</span>
              </div>
              <form
                className="metadata-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const message = validateMetadata(
                    metadata.date,
                    metadata.number,
                    metadata.serial,
                  );
                  setError(message);
                  if (!message) {
                    setStep(3);
                    setConfirmed(false);
                  }
                }}
              >
                <span className="black-label">Сверьте с обложкой</span>
                <h2>Всё верно?</h2>
                <p>
                  Если дата и номер были в имени файла, мы подставили их.
                  Проверьте и при необходимости исправьте.
                </p>
                <label>
                  Дата выпуска
                  <input
                    type="date"
                    required
                    min="1996-01-01"
                    max="2007-12-31"
                    value={metadata.date}
                    onChange={(e) =>
                      setMetadata({...metadata, date: e.target.value})
                    }
                  />
                </label>
                <div className="field-pair">
                  <label>
                    Номер выпуска
                    <input
                      required
                      inputMode="numeric"
                      placeholder="01"
                      maxLength={3}
                      value={metadata.number}
                      onChange={(e) =>
                        setMetadata({...metadata, number: e.target.value})
                      }
                    />
                  </label>
                  <label>
                    Сквозной номер
                    <input
                      inputMode="numeric"
                      placeholder="0066"
                      maxLength={5}
                      value={metadata.serial}
                      onChange={(e) =>
                        setMetadata({...metadata, serial: e.target.value})
                      }
                    />
                    <small>В скобках, если указан</small>
                  </label>
                </div>
                <div className="file-summary">
                  <FileUp size={22} />
                  <div>
                    <b>{draft.file.name}</b>
                    <span>
                      {(draft.file.size / 1024 / 1024).toLocaleString("ru-RU", {
                        maximumFractionDigits: 1,
                      })}{" "}
                      МБ · Страниц: {draft.pdf.numPages}
                    </span>
                  </div>
                </div>
                {duplicate && (
                  <p className="notice">
                    Этот выпуск уже есть в архиве. Вы можете продолжить
                    проверку, копия в архив не добавится.
                  </p>
                )}
                <div className="button-row">
                  <button className="primary-button" type="submit">
                    К просмотру страниц
                    <ArrowRight size={18} />
                  </button>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => {
                      setStep(1);
                      setError("");
                    }}
                  >
                    Другой файл
                  </button>
                </div>
              </form>
            </section>
          )}
          {step === 3 && draft && (
            <section className="review-step">
              <div className="review-topline">
                <div>
                  <h2>Проверьте страницы</h2>
                  <p>
                    Скан читается, страницы идут по порядку и ничего не
                    обрезано.
                  </p>
                </div>
                <span className="sheet-count">
                  {page} / {draft.pdf.numPages}
                </span>
              </div>
              {draft.largePages.length > 0 && (
                <p className="notice">
                  Увеличенный размер у страниц: {draft.largePages.join(", ")}.
                  Это допустимо, проверьте, что они целиком попали в скан.
                </p>
              )}
              <div className="review-workspace">
                <nav
                  className="review-thumbnails"
                  aria-label="Страницы добавленного PDF"
                >
                  {draft.thumbnails.map((src, index) => (
                    <button
                      key={index}
                      className={`thumbnail ${page === index + 1 ? "selected" : ""}`}
                      aria-label={`Посмотреть страницу ${index + 1}`}
                      aria-current={page === index + 1 ? "page" : undefined}
                      onClick={() => setPage(index + 1)}
                    >
                      <img src={src} alt="" />
                      <span>
                        {index + 1}
                        {draft.largePages.includes(index + 1)
                          ? " · большой"
                          : ""}
                      </span>
                    </button>
                  ))}
                </nav>
                <div className="review-canvas">
                  <PdfCanvas pdf={draft.pdf} page={page} width={700} />
                </div>
              </div>
              <div className="review-pagination">
                <button
                  className="outline-button"
                  disabled={page <= 1}
                  onClick={() => setPage((v) => v - 1)}
                >
                  <ChevronLeft size={18} />
                  Предыдущий
                </button>
                <span>
                  Страница {page} из {draft.pdf.numPages}
                </span>
                <button
                  className="outline-button"
                  disabled={page >= draft.pdf.numPages}
                  onClick={() => setPage((v) => v + 1)}
                >
                  Следующий
                  <ChevronRight size={18} />
                </button>
              </div>
              <label className="confirm-label">
                <Checkbox
                  checked={confirmed}
                  onCheckedChange={(value) => setConfirmed(value === true)}
                />
                Я проверил(а) дату, номер и страницы выпуска
              </label>
              <div className="button-row">
                <button
                  className="primary-button"
                  disabled={!confirmed || sending}
                  onClick={() => void submitForReview()}
                >
                  {sending ? "Отправляем…" : "Отправить на проверку"}
                  <Check size={18} />
                </button>
                <button
                  className="text-button"
                  onClick={() => {
                    setStep(2);
                    setError("");
                  }}
                >
                  Назад к данным
                </button>
              </div>
              <p className="local-only">
                PDF попадёт в защищённую очередь на проверку. В публичном архиве
                выпуск появится после одобрения куратором.
              </p>
            </section>
          )}
        </>
      )}
    </main>
  );
}

export default function Home() {
  const [screen, setScreen] = useState<Screen>({kind: "archive"});
  const [year, setYear] = useState(2000);
  const [archiveIssues, setArchiveIssues] = useState<Issue[]>(staticIssues);
  // «?author=…» (src/authorLink.ts) opens the archive with that author's card.
  const [linkedName, setLinkedName] = useState(() => linkedAuthor());
  // A person in «Люди» with a card: opens it here, without reloading the page.
  const openAuthor = (event: React.MouseEvent, name: string) => {
    event.preventDefault();
    // The whole address: a «#creators» left in it would scroll a shared link to «Люди».
    window.history.pushState(null, "", authorHref(name));
    setLinkedName(name);
    setSearchOpen(true);
    window.scrollTo({top: 0, behavior: "smooth"});
  };
  const [searchOpen, setSearchOpen] = useState(() => linkedName !== null);
  // Curator tools appear only for a curator signed in through Cloudflare Access.
  const [isCurator, setIsCurator] = useState(false);
  useEffect(() => {
    if (!__ADMIN__ || isPublicSite()) return;
    void jsonRequest<{role: string | null}>("/api/admin/whoami")
      .then((me) => setIsCurator(me.role === "curator"))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    void fetch(manifestUrl(), {cache: "no-store"})
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (!payload || !Array.isArray(payload.issues)) return;
        const dynamic = payload.issues.filter(
          (item: Issue) =>
            item &&
            typeof item.year === "number" &&
            typeof item.number === "string" &&
            typeof item.serial === "string" &&
            Number.isInteger(item.pages) &&
            item.pages > 0 &&
            typeof item.pdfUrl === "string" &&
            /^(https:\/\/|\/(?!\/))/.test(item.pdfUrl),
        );
        const merged = new Map(
          staticIssues.map((item) => [
            `${item.year}/${Number(item.number)}/${Number(item.serial)}`,
            item,
          ]),
        );
        for (const item of dynamic)
          merged.set(
            `${item.year}/${Number(item.number)}/${Number(item.serial)}`,
            item,
          );
        setArchiveIssues(
          [...merged.values()].sort(
            (a, b) =>
              a.date.localeCompare(b.date) ||
              Number(a.number) - Number(b.number),
          ),
        );
      })
      .catch(() => undefined);
  }, []);
  const navigate = useCallback(
    (next: Screen) => {
      if (next.kind === "upload" && isPublicSite()) {
        window.location.assign(adminUrl());
        return;
      }
      setScreen(next);
      const issue =
        next.kind === "reader"
          ? archiveIssues.find((item) => item.id === next.id)
          : undefined;
      // From «/pager/…» too: the hash routes live at the root.
      go(
        next.kind === "reader" && issue
          ? `/${issueRoute(issue)}`
          : next.kind === "upload"
            ? "/#add"
            : "/#archive",
      );
    },
    [archiveIssues],
  );
  useEffect(() => {
    const update = () => {
      // An old link «#pager/Спорти» moves to its path «/pager/Спорти».
      if (isPagerHash(window.location.hash))
        window.history.replaceState(null, "", `/${window.location.hash.slice(1)}`);
      const hash = window.location.hash;
      const issueMatch = hash.match(
        /^#issue-(\d{4})-(\d{1,3})-(\d{4,5})(?:-p(\d+))?$/,
      );
      const yearMatch = hash.match(/^#year-(\d{4})$/);
      const linkedIssue = issueMatch
        ? archiveIssues.find(
            (issue) =>
              issue.year === Number(issueMatch[1]) &&
              issue.number === issueMatch[2].padStart(2, "0") &&
              issue.serial === issueMatch[3].padStart(4, "0"),
          )
        : undefined;
      if (pagerRouteOf(window.location.pathname, hash)) {
        // The section scrolls by itself: Back to the feed returns to the same place in it.
        setScreen((current) => (current.kind === "pager" ? current : {kind: "pager"}));
        return;
      } else if (hash === "#authors" && !isPublicSite()) {
        setScreen({kind: "authors"});
      } else if (hash.startsWith("#add")) {
        if (isPublicSite()) {
          window.location.replace(adminUrl());
          return;
        }
        setScreen({kind: "upload"});
      } else if (linkedIssue) {
        setYear(linkedIssue.year);
        setScreen({
          kind: "reader",
          id: linkedIssue.id,
          page: issueMatch?.[4] ? Number(issueMatch[4]) : 1,
        });
      } else {
        setScreen({kind: "archive"});
        if (yearMatch && years.includes(Number(yearMatch[1])))
          setYear(Number(yearMatch[1]));
      }
      if (hash === "#about" || hash === "#creators")
        requestAnimationFrame(() =>
          document
            .getElementById(hash.slice(1))
            ?.scrollIntoView({behavior: "smooth"}),
        );
      else window.scrollTo(0, 0);
    };
    update();
    const stopRoutes = onRoute(update);
    const stopLinks = routeLinks();
    return () => {
      stopRoutes();
      stopLinks();
    };
  }, [archiveIssues]);
  const back = useCallback(() => navigate({kind: "archive"}), [navigate]);
  useEffect(() => {
    // The «Пейджер» section names its own pages (a profile's nick).
    if (screen.kind === "pager") return;
    const activeIssue =
      screen.kind === "reader"
        ? archiveIssues.find((item) => item.id === screen.id)
        : undefined;
    document.title =
      screen.kind === "reader"
        ? `${activeIssue ? issueShortLabel(activeIssue) : "№"} · Первый Пилот`
        : screen.kind === "upload"
          ? "Добавить выпуск · Первый Пилот"
          : "Первый Пилот · Архив газеты 1996–2007";
  }, [screen]);
  if (screen.kind === "reader")
    return (
      <Reader
        key={screen.id}
        issue={
          archiveIssues.find((issue) => issue.id === screen.id) ??
          archiveIssues[0]
        }
        initialPage={screen.page}
        onBack={back}
      />
    );
  const yearMonths = yearMonthsLabel(
    archiveIssues.filter((issue) => issue.year === year),
  );
  return (
    <>
      <a className="skip-link" href="#main">
        К содержимому
      </a>
      <header className="site-header shell">
        <nav aria-label="Основная навигация">
          <a
            href="#archive"
            className={screen.kind === "archive" ? "active" : ""}
          >
            Архив
          </a>
          <a
            href="#about"
            onClick={() => {
              if (screen.kind !== "archive") setScreen({kind: "archive"});
            }}
          >
            О газете
          </a>
          <a
            href="#creators"
            onClick={() => {
              if (screen.kind !== "archive") setScreen({kind: "archive"});
            }}
          >
            Люди
          </a>
          <a href="/pager" className={screen.kind === "pager" ? "active" : ""}>
            Пейджер
          </a>
          {__ADMIN__ && isCurator && (
            <a
              href="#authors"
              className={screen.kind === "authors" ? "active" : ""}
            >
              Имена авторов
            </a>
          )}
        </nav>
        {/* Uploading lives on the admin site; the public site links there from the footer.
            On the upload page itself the button would lead nowhere. */}
        {__ADMIN__ && screen.kind !== "upload" && (
          <button
            className="header-add"
            onClick={() => navigate({kind: "upload"})}
          >
            <Plus size={18} />
            <span>Добавить выпуск</span>
          </button>
        )}
        <AdultBadge />
      </header>
      {screen.kind === "pager" ? (
        <Suspense fallback={<main id="main" className="shell pager-page" />}>
          <PagerSection issues={archiveIssues} />
        </Suspense>
      ) : screen.kind === "upload" ? (
        __ADMIN__ ? <Upload onBack={back} /> : null
      ) : screen.kind === "authors" && isCurator ? (
        <Suspense fallback={null}>
          <CuratorAuthors issues={archiveIssues} onBack={back} />
        </Suspense>
      ) : (
        <main id="main" className="shell archive-page">
          <SloganStrip />
          <section className="masthead">
            <div className="masthead-brand">
              <Brand year={year} />
            </div>
            <div className="masthead-description">
              <span className="black-label">Электронный архив</span>
              <p>
                Молодёжная газета
                <br />
                Комсомольска-на-Амуре
              </p>
              <span className="archive-dates">1996–2007</span>
            </div>
          </section>
          <div className="archive-title">
            <h1>
              <span className="visually-hidden">Архив газеты «Первый Пилот». </span>
              <span>Выходила с 10.10.96</span>
            </h1>
            <div className="archive-title-side">
              <span>{issueCountLabel(archiveIssues.length)} в архиве</span>
              <button
                className="archive-search-toggle"
                aria-expanded={searchOpen}
                onClick={() => {
                  if (searchOpen) showAuthorInAddress(null);
                  setSearchOpen(!searchOpen);
                }}
              >
                {searchOpen ? (
                  <X size={18} aria-hidden="true" />
                ) : (
                  <Search size={18} aria-hidden="true" />
                )}
                Найти автора
              </button>
            </div>
          </div>
          {searchOpen && (
            <AuthorSearch
              key={linkedName ?? ""}
              issues={archiveIssues}
              linked={linkedName}
              onClose={() => {
                showAuthorInAddress(null);
                setSearchOpen(false);
              }}
            />
          )}
          <nav className="year-picker" aria-label="Выбрать год">
            {years.map((value) => (
              <a
                key={value}
                className={`${year === value ? "selected " : ""}${archiveIssues.some((issue) => issue.year === value) ? "has-issues" : ""}`}
                href={yearRoute(value)}
                aria-current={year === value ? "page" : undefined}
              >
                {value}
              </a>
            ))}
          </nav>
          <section
            className="archive-content"
            aria-label={`Выпуски за ${year} год`}
          >
            <aside className="year-summary">
              <span className="black-label">Подшивка</span>
              <h2>{year}</h2>
              <p>
                {yearMonths
                  ? `${yearMonths} ${year} года`
                  : "Этот год ещё ждёт своих выпусков."}
              </p>
              <div className="year-total">
                {archiveIssues.filter((issue) => issue.year === year).length
                  ? issueCountLabel(
                      archiveIssues.filter((issue) => issue.year === year)
                        .length,
                    )
                  : "Нет загруженных выпусков"}
              </div>
              <div className="archive-note">
                <p>Обложки и все страницы выпуска</p>
              </div>
            </aside>
            {archiveIssues.some((issue) => issue.year === year) ? (
              <div className="issue-grid">
                {archiveIssues
                  .filter((issue) => issue.year === year)
                  .map((issue) => (
                    <article className="issue-card" key={issue.id}>
                      <button
                        className="cover-button"
                        onClick={() => navigate({kind: "reader", id: issue.id})}
                        aria-label={`Читать ${isSpecial(issue) ? "спецвыпуск" : `выпуск № ${issue.number}`} от ${issue.dateLabel}`}
                      >
                        <div className="cover-frame">
                          <img
                            src={scanUrl(issue, 1)}
                            alt={`Обложка газеты Первый Пилот ${issueLabel(issue)}, ${issue.dateLabel}`}
                            width={issue.id === 1 ? 892 : 925}
                            height={1300}
                            fetchPriority="high"
                          />
                          <span className="cover-read">
                            Открыть выпуск
                            <ArrowRight size={20} />
                          </span>
                        </div>
                      </button>
                      <div className="issue-meta">
                        <h3>
                          {isSpecial(issue) ? issueLabel(issue) : <>№ {issue.number} <span>({issue.serial})</span></>}
                        </h3>
                        <a
                          className="issue-arrow"
                          href={issueRoute(issue)}
                          aria-label={`Открыть ${isSpecial(issue) ? "спецвыпуск" : `выпуск № ${issue.number}`}`}
                        >
                          <ArrowRight size={24} />
                        </a>
                        <time dateTime={issue.date}>{issue.dateLabel}</time>
                        <span className="issue-format">
                          PDF · {issue.pages} стр.
                        </span>
                        {/* A scan without some pages: a label, so it shows before the issue is opened. */}
                        {missingPages(issueKey(issue)).length > 0 && (
                          <span className="issue-gap">
                            Неполный: нет стр. {missingLabel(missingPages(issueKey(issue)))}
                          </span>
                        )}
                      </div>
                    </article>
                  ))}
              </div>
            ) : (
              <div className="empty-year">
                <div className="empty-lines" aria-hidden="true">
                  ПП
                </div>
                <h3>За {year} год пока пусто</h3>
                <p>
                  В архиве пока нет оцифрованных выпусков за этот год. Если у
                  вас есть другие сканы, попробуйте форму добавления.
                </p>
                <div className="button-row">
                  <button
                    className="primary-button"
                    onClick={() => setYear(2000)}
                  >
                    К выпускам 2000 года
                    <ArrowRight size={18} />
                  </button>
                  <button
                    className="text-button"
                    onClick={() => navigate({kind: "upload"})}
                  >
                    Добавить PDF
                    <Plus size={17} />
                  </button>
                </div>
              </div>
            )}
          </section>
          <section className="about-section" id="about">
            <div>
              <span className="black-label">О газете</span>
              <h2>Молодёжный еженедельник</h2>
            </div>
            <div>
              <p>
                «Первый Пилот» – молодёжная газета Комсомольска-на-Амуре. Здесь
                собираем выпуски за 1996–2007 годы, чтобы их снова можно было
                читать.
              </p>
              <p>
                В выпусках газеты: городские новости, музыка, кино, письма
                читателей и телепрограмма. Газета остаётся целиком – вместе с
                рекламой и кроссвордами.
              </p>
            </div>
            {__ADMIN__ && (
              <aside>
                <h3>Сохранился выпуск?</h3>
                <p>
                  Попробуйте добавить PDF. Для этого не нужны специальные
                  программы.
                </p>
                <button
                  className="underlined-button"
                  onClick={() => navigate({kind: "upload"})}
                >
                  Добавить выпуск
                  <ArrowRight size={18} />
                </button>
                <small>После проверки куратором выпуск появится в архиве</small>
              </aside>
            )}
          </section>
          <section
            className="creators-section"
            id="creators"
            aria-labelledby="creators-title"
          >
            <div className="creators-heading">
              <span className="black-label">Люди «Пилота»</span>
              <h2 id="creators-title">Кто делал газету</h2>
              <p>
                Имена людей, связанных с газетой. Состав постепенно уточняем по
                сохранившимся номерам и воспоминаниям.
              </p>
            </div>
            <div className="creator-list">
              <article>
                <strong>Олеся <i className="surname">Луконина</i></strong>
              </article>
              <article>
                <strong>Константин <i className="surname">Луконин</i></strong>
              </article>
              <article>
                <strong>Павел <i className="surname">Трутнев</i></strong>
              </article>
              <article>
                <strong>Александр <i className="surname">Бочкарев</i></strong>
              </article>
              <article>
                <strong>Вадим <i className="surname">Горуленко</i></strong>
              </article>
              <article>
                <strong>Ульяна <i className="surname">Крикливая</i></strong>
              </article>
              <article>
                <strong>Алексей <i className="surname">Ларин</i></strong>
              </article>
              <article>
                <strong>Светлана <i className="surname">Безрукова</i></strong>
              </article>
              <article>
                <strong>Наталья <i className="surname">Останина</i></strong>
              </article>
              <article>
                <strong>Ольга <i className="surname">Харламова</i></strong>
              </article>
              <article>
                <strong>Анна <i className="surname">Сидорова</i></strong>
              </article>
              <article>
                <strong>Сергей <i className="surname">Долженко</i></strong>
              </article>
              <article>
                <strong>Сергей <i className="surname">Бадулин</i></strong>
              </article>
              <article>
                <strong>Марина <i className="surname">Бабич</i></strong>
              </article>
              <article>
                <strong>Кирилл <i className="surname">Маковеев</i></strong>
              </article>
              <article>
                <strong>Александр <i className="surname">Утюпин</i></strong>
              </article>
              <article>
                <strong>Ирина <i className="surname">Луконина</i></strong>
              </article>
              <article>
                <strong>Леонид <i className="surname">Шевченко</i></strong>
              </article>
              <article>
                <strong>Евгения <i className="surname">Белоусова</i></strong>
              </article>
              <article>
                <a className="creator-link" href={authorHref("Захар Веселов")} onClick={(event) => openAuthor(event, "Захар Веселов")}>
                  <strong>Захар <i className="surname">Веселов</i></strong>
                  <span>рисунки и материалы</span>
                </a>
              </article>
              <article>
                <strong>Владимир <i className="surname">Ерошенко</i></strong>
              </article>
              <article>
                <strong>Дарья <i className="surname">Демешко</i></strong>
              </article>
            </div>
          </section>
        </main>
      )}
      <footer className="site-footer shell">
        <span>Первый Пилот © Архив газеты</span>
        {!__ADMIN__ && (
          <a className="footer-add" href={adminUrl()}>
            Добавить выпуск
          </a>
        )}
        <span>Комсомольск-на-Амуре · 1996–2007</span>
      </footer>
    </>
  );
}
