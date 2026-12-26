/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { cl } from "./utils";

/** CSS pixels of hidden text per dot */
const IDLE_AREA_PER_DOT = 20;
const MAX_IDLE_DOTS = 9_000;
const MAX_REVEAL_DOTS = 14_000;
const DOT_SIZE = 1.5;
const FRAME_INTERVAL = 1000 / 40;

const WAVE_DURATION = 450;
const TRAVEL_DURATION = 650;
const FADE_DURATION = 250;

const ALPHA_LEVELS = 6;
const REVEAL_SELECTOR = '[id^="message-content-"], [id^="message-accessories-"]';

interface Point {
    x: number;
    y: number;
}

/** A message that is being revealed. Its dots move along if the chat scrolls or shifts meanwhile */
interface RevealGroup {
    element: Element;
    top: number;
    delay: number;
}

/** The dots of a hidden message, and where that message was when they were drawn */
interface IdleGroup {
    top: number;
    dots: Point[];
}

interface RevealDot {
    from: Point;
    to: Point;
    bend: number;
    group: RevealGroup;
}

/** Cheap deterministic noise between 0 and 1, so that dots don't need any state between frames */
function noise(seed: number) {
    const x = Math.sin(seed * 12.9898) * 43758.5453;
    return x - Math.floor(x);
}

const easeInOut = (t: number) => t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
const byReadingOrder = (a: Point, b: Point) => Math.floor(a.y / 22) - Math.floor(b.y / 22) || a.x - b.x;
const spread = (size: number) => (Math.random() - 0.5) * size;

/**
 * Covers the hidden messages inside of root with drifting dots, and can turn those dots into the actual messages
 * @param root The positioned element that the canvas fills
 */
export function createParticles(root: HTMLElement, canvas: HTMLCanvasElement, reducedMotion: boolean) {
    const win = root.ownerDocument.defaultView ?? window;
    const ctx = canvas.getContext("2d")!;

    let frame = 0;
    let lastDraw = 0;
    let idleGroups = new Map<Element | null, IdleGroup>();
    let fades: Animation[] = [];

    // Batching dots by opacity is a lot faster than changing the canvas state for each of them
    const levels: number[][] = Array.from({ length: ALPHA_LEVELS }, () => []);

    function addDot(x: number, y: number, alpha: number) {
        const level = Math.min(ALPHA_LEVELS, Math.round(alpha * ALPHA_LEVELS));
        if (level > 0) levels[level - 1].push(x, y);
    }

    /** The area that messages are visible in, relative to root */
    function getViewport() {
        const base = root.getBoundingClientRect();
        const area = (root.querySelector('[class*="messagesWrapper_"]') ?? root).getBoundingClientRect();
        return {
            base,
            left: area.left - base.left,
            top: area.top - base.top,
            right: area.right - base.left,
            bottom: area.bottom - base.top
        };
    }

    function paint(viewport: ReturnType<typeof getViewport>) {
        const scale = win.devicePixelRatio || 1;
        const width = Math.round(viewport.base.width * scale);
        const height = Math.round(viewport.base.height * scale);
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }

        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.clearRect(0, 0, viewport.base.width, viewport.base.height);
        ctx.save();
        ctx.beginPath();
        ctx.rect(viewport.left, viewport.top, viewport.right - viewport.left, viewport.bottom - viewport.top);
        ctx.clip();
        ctx.fillStyle = win.getComputedStyle(canvas).color;
        levels.forEach((dots, i) => {
            ctx.globalAlpha = (i + 1) / ALPHA_LEVELS;
            for (let j = 0; j < dots.length; j += 2) ctx.fillRect(dots[j], dots[j + 1], DOT_SIZE, DOT_SIZE);
            dots.length = 0;
        });
        ctx.restore();
    }

    function drawIdle(now: number) {
        const viewport = getViewport();
        const { base } = viewport;

        const areas: { x: number; y: number; width: number; height: number; seed: number; dots: Point[]; }[] = [];
        let totalArea = 0;
        idleGroups = new Map();
        root.querySelectorAll(`.${cl("spoiler")}, .${cl("media")}`).forEach((element, elementIndex) => {
            const message = element.closest(REVEAL_SELECTOR);
            const dots: Point[] = [];
            idleGroups.set(message, { top: message ? message.getBoundingClientRect().top - base.top : 0, dots });

            Array.from(element.getClientRects()).forEach((rect, line) => {
                const y = rect.top - base.top;
                if (rect.width < 1 || y > viewport.bottom || y + rect.height < viewport.top) return;
                areas.push({ x: rect.left - base.left, y, width: rect.width, height: rect.height, seed: elementIndex * 131 + line * 17, dots });
                totalArea += rect.width * rect.height;
            });
        });

        const areaPerDot = Math.max(IDLE_AREA_PER_DOT, totalArea / MAX_IDLE_DOTS);
        const time = reducedMotion ? 0 : now;

        for (const area of areas) {
            const count = Math.ceil(area.width * area.height / areaPerDot);
            for (let i = 0; i < count; i++) {
                const id = area.seed * 1009 + i;
                const lifetime = 900 + noise(id) * 1500;
                const age = time / lifetime + noise(id + 0.3);
                // Every dot respawns somewhere else once it has faded out
                const life = id + Math.floor(age) * 7.77;
                const progress = age % 1;

                const x = area.x + noise(life + 0.1) * area.width + (noise(life + 0.5) - 0.5) * 12 * progress;
                const y = area.y + noise(life + 0.2) * area.height + (noise(life + 0.6) - 0.5) * 8 * progress;
                area.dots.push({ x, y });
                addDot(x, y, reducedMotion ? 0.6 : Math.sin(Math.PI * progress) * (0.45 + noise(id + 0.7) * 0.55));
            }
        }

        paint(viewport);
    }

    /**
     * Finds out which pixels the text and images of the given elements cover, by drawing them onto a hidden canvas
     * @returns The pixels of each group, in the same order as the groups
     */
    function sampleTargets(groups: RevealGroup[], viewport: ReturnType<typeof getViewport>) {
        const { base } = viewport;
        const width = Math.ceil(base.width);
        const height = Math.ceil(base.height);
        const targets = groups.map((): Point[] => []);
        if (!width || !height) return targets;

        const buffer = root.ownerDocument.createElement("canvas");
        buffer.width = width;
        buffer.height = height;
        const bufferCtx = buffer.getContext("2d", { willReadFrequently: true })!;
        const range = root.ownerDocument.createRange();
        const ascents = new Map<string, number>();

        for (const { element } of groups) {
            // Sparse, since these are areas rather than thin letters
            for (const media of element.querySelectorAll("img, video, canvas")) {
                const rect = media.getBoundingClientRect();
                for (let i = 0; i < rect.width * rect.height / 40; i++)
                    bufferCtx.fillRect(rect.left - base.left + Math.random() * rect.width, rect.top - base.top + Math.random() * rect.height, 1, 1);
            }

            const walker = root.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const node = walker.currentNode as Text;
                // For example buttons that only show up on hover
                if (!node.parentElement!.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;

                const style = win.getComputedStyle(node.parentElement!);
                const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                bufferCtx.font = font;

                let ascent = ascents.get(font);
                if (ascent == null) ascents.set(font, ascent = bufferCtx.measureText("x").fontBoundingBoxAscent);

                for (const word of node.data.matchAll(/\S+/g)) {
                    range.setStart(node, word.index);
                    range.setEnd(node, word.index + word[0].length);
                    const rect = range.getClientRects()[0];
                    if (rect) bufferCtx.fillText(word[0], rect.left - base.left, rect.top - base.top + ascent);
                }
            }
        }

        const pixels = bufferCtx.getImageData(0, 0, width, height).data;
        let total = 0;
        groups.forEach(({ element }, i) => {
            const rect = element.getBoundingClientRect();
            const bottom = Math.min(height, viewport.bottom, rect.bottom - base.top);
            for (let y = Math.max(0, Math.floor(Math.max(viewport.top, rect.top - base.top))); y < bottom; y++) {
                for (let x = 0; x < width; x++) {
                    if (pixels[(y * width + x) * 4 + 3] > 100) targets[i].push({ x, y });
                }
            }
            total += targets[i].length;
        });

        // A random subset, since taking every nth pixel would leave visible patterns in the letters
        const keep = MAX_REVEAL_DOTS / total;
        return keep >= 1 ? targets : targets.map(points => points.filter(() => Math.random() < keep));
    }

    function startReveal(groups: RevealGroup[], origin: Point) {
        const viewport = getViewport();
        const { base } = viewport;
        const maxDistance = Math.hypot(base.width, base.height) / 2 || 1;

        for (const group of groups) {
            const rect = group.element.getBoundingClientRect();
            group.top = rect.top - base.top;
            const nearestX = Math.min(Math.max(origin.x, rect.left - base.left), rect.right - base.left);
            const distance = Math.hypot(nearestX - origin.x, group.top + rect.height / 2 - origin.y);
            group.delay = Math.min(1, distance / maxDistance) * WAVE_DURATION;
        }

        // The browser doesn't paint in between, so the messages don't flash up
        fades.forEach(fade => fade.cancel());
        const targets = sampleTargets(groups, viewport);
        const dots = groups.flatMap((group, i) => {
            const idle = idleGroups.get(group.element);
            const sources = idle?.dots.sort(byReadingOrder) ?? [];
            const shift = group.top - (idle?.top ?? 0);

            // Both are in reading order, so matching them by position keeps every dot close to where it already was
            return targets[i].sort(byReadingOrder).map((to, j): RevealDot => {
                const source = sources[Math.floor(j / targets[i].length * sources.length)];
                const from = source ? { x: source.x, y: source.y + shift } : to;
                return {
                    from: { x: from.x + spread(16), y: from.y + spread(16) },
                    to,
                    bend: spread(50),
                    group
                };
            });
        });

        fades = groups.map(({ element, delay }) => element.animate(
            [{ opacity: 0 }, { opacity: 1 }],
            { delay: delay + TRAVEL_DURATION * 0.85, duration: FADE_DURATION, fill: "backwards", easing: "ease-out" }
        ));

        const start = win.performance.now();
        const duration = WAVE_DURATION + TRAVEL_DURATION + FADE_DURATION;

        (function draw() {
            const elapsed = win.performance.now() - start;
            const currentViewport = getViewport();
            if (elapsed >= duration) {
                paint(currentViewport);
                fades = [];
                return;
            }

            const shifts = new Map(groups.map(group => [group, group.element.getBoundingClientRect().top - currentViewport.base.top - group.top]));
            for (const { from, to, bend, group } of dots) {
                const time = elapsed - group.delay;
                const travel = easeInOut(Math.min(1, Math.max(0, time / TRAVEL_DURATION)));
                const fade = Math.min(1, Math.max(0, (time - TRAVEL_DURATION * 0.95) / FADE_DURATION));
                const curve = Math.sin(Math.PI * travel) * bend;
                addDot(
                    from.x + (to.x - from.x) * travel + curve,
                    from.y + (to.y - from.y) * travel - curve * 0.6 + shifts.get(group)!,
                    (0.55 + 0.45 * travel) * (1 - fade)
                );
            }
            paint(currentViewport);
            frame = win.requestAnimationFrame(draw);
        })();
    }

    function stop() {
        win.cancelAnimationFrame(frame);
        fades.forEach(fade => fade.cancel());
        fades = [];
    }

    return {
        stop,

        hide() {
            stop();
            (function loop() {
                const now = win.performance.now();
                if (now - lastDraw >= (reducedMotion ? 250 : FRAME_INTERVAL)) {
                    lastDraw = now;
                    drawIdle(now);
                }
                frame = win.requestAnimationFrame(loop);
            })();
        },

        /**
         * Call this right after the actual messages were rendered, before the browser paints them
         * @param origin Where the reveal spreads out from, relative to root
         */
        reveal(origin: Point) {
            stop();

            const { base } = getViewport();
            const groups = Array.from(root.querySelectorAll(REVEAL_SELECTOR))
                .filter(element => {
                    const rect = element.getBoundingClientRect();
                    return rect.height > 0 && rect.bottom > base.top && rect.top < base.bottom;
                })
                .map(element => ({ element, top: 0, delay: 0 }));

            if (reducedMotion) {
                paint(getViewport());
                fades = groups.map(({ element }) => element.animate([{ opacity: 0 }, { opacity: 1 }], 200));
                return;
            }

            // Discord adjusts the scroll position after the messages change size, so keep them invisible until that has settled
            fades = groups.map(({ element }) => element.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1000 }));
            frame = win.requestAnimationFrame(() => {
                frame = win.requestAnimationFrame(() => startReveal(groups, origin));
            });
        }
    };
}
