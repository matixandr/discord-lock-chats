/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { createRenderer, DotKind, FADE_DURATION, FLOATS_PER_DOT, TRAVEL_DURATION } from "./renderer";
import { cl } from "./utils";

/** CSS pixels of hidden text per dot */
const AREA_PER_DOT = 18;
const MAX_IDLE_DOTS = 12_000;
const MAX_REVEAL_DOTS = 24_000;
/** Roughly how much of a line of text is covered by the actual letters */
const LETTER_COVERAGE = 0.15;

const WAVE_DURATION = 0.4;
const MEASURE_INTERVAL = 200;
/** Milliseconds of work per frame while preparing the reveal, so that the dots keep moving meanwhile */
const FRAME_BUDGET = 5;

/** Height of the bands that dots are matched in, so that they mostly move sideways */
const LINE_HEIGHT = 22;
const MESSAGE_SELECTOR = '[id^="message-content-"], [id^="message-accessories-"]';

interface Area {
    message: string;
    /** Top of the message when this was measured */
    messageTop: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

interface IdleDot {
    area: Area;
    random: number[];
}

interface RevealedMessage {
    element: HTMLElement;
    top: number;
    bottom: number;
    delay: number;
}

/** The element of a message changes once it is rendered, and its id also occurs in replies to it */
const getKey = (element: Element | null) => element ? `${element.closest("li")?.id}/${element.id}` : "";

/**
 * Covers the hidden messages inside of root with drifting dots, and can turn those dots into the actual messages
 * @param root The positioned element that the canvas fills
 */
export function createParticles(root: HTMLElement, canvas: HTMLCanvasElement, reducedMotion: boolean) {
    const doc = root.ownerDocument;
    const win = doc.defaultView ?? window;
    const buffer = doc.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const range = doc.createRange();

    // Themes may use any color format, so let the canvas convert it
    buffer.fillStyle = win.getComputedStyle(canvas).color;
    buffer.fillRect(0, 0, 1, 1);
    const color = Array.from(buffer.getImageData(0, 0, 1, 1).data.slice(0, 3), channel => channel / 255);
    const renderer = createRenderer(canvas, win.devicePixelRatio || 1, color);
    if (!renderer) root.classList.add(cl("no-dots"));

    const startTime = win.performance.now();
    const getTime = () => reducedMotion ? 1 : (win.performance.now() - startTime) / 1000;

    let frame = 0;
    let fades: Animation[] = [];
    let idleDots: IdleDot[] = [];
    let bounds = measureBounds();
    let areaKey = "";

    /** The size of root, and the part of it that messages are visible in */
    function measureBounds() {
        const base = root.getBoundingClientRect();
        const visible = (root.querySelector('[class*="messagesWrapper_"]') ?? root).getBoundingClientRect();
        return {
            x: base.left,
            y: base.top,
            width: base.width,
            height: base.height,
            clip: {
                left: visible.left - base.left,
                top: visible.top - base.top,
                right: visible.right - base.left,
                bottom: visible.bottom - base.top
            }
        };
    }

    function measureAreas() {
        bounds = measureBounds();
        const areas: Area[] = [];

        for (const element of root.querySelectorAll(`.${cl("spoiler")}, .${cl("media")}`)) {
            const message = element.closest(MESSAGE_SELECTOR);
            const outer = (message ?? element).getBoundingClientRect();
            const messageTop = outer.top - bounds.y;
            if (messageTop > bounds.clip.bottom || outer.bottom - bounds.y < bounds.clip.top) continue;

            for (const rect of element.getClientRects()) {
                if (rect.width >= 1)
                    areas.push({ message: getKey(message), messageTop, x: rect.left - bounds.x, y: rect.top - bounds.y, width: rect.width, height: rect.height });
            }
        }
        return areas;
    }

    function writeDot(data: Float32Array, index: number, { area, random }: IdleDot, target: ArrayLike<number>, delay: number, bend: number, kind: DotKind) {
        const i = index * FLOATS_PER_DOT;
        data[i] = area.x;
        data[i + 1] = area.y;
        data[i + 2] = area.width;
        data[i + 3] = area.height;
        data[i + 4] = random[0];
        data[i + 5] = random[1];
        data[i + 6] = random[2];
        data[i + 7] = random[3];
        data[i + 8] = target[0];
        data[i + 9] = target[1];
        data[i + 10] = delay;
        data[i + 11] = bend;
        data[i + 12] = kind;
    }

    const createDot = (area: Area): IdleDot => ({ area, random: [Math.random(), Math.random(), Math.random(), Math.random()] });

    function updateIdleDots() {
        const areas = measureAreas();
        const key = areas.map(({ x, y, width, height }) => `${x},${y},${width},${height}`).join();
        if (key === areaKey) return;
        areaKey = key;

        const totalArea = areas.reduce((sum, area) => sum + area.width * area.height, 0);
        const areaPerDot = Math.max(AREA_PER_DOT, totalArea / MAX_IDLE_DOTS);

        // Reuse the randomness of the previous dots, so that they don't jump around when a message is added
        const previous = idleDots;
        idleDots = [];
        for (const area of areas) {
            const count = Math.ceil(area.width * area.height / areaPerDot);
            for (let i = 0; i < count; i++) {
                const random = previous[idleDots.length]?.random;
                idleDots.push(random ? { area, random } : createDot(area));
            }
        }

        const data = new Float32Array(idleDots.length * FLOATS_PER_DOT);
        idleDots.forEach((dot, i) => writeDot(data, i, dot, [0, 0], 0, 0, DotKind.Normal));
        renderer?.upload(data);
    }

    function draw(revealTime = -1, shift = 0) {
        renderer?.draw({ width: bounds.width, height: bounds.height, clip: bounds.clip, time: getTime(), revealTime, shift });
    }

    function clear() {
        renderer?.upload(new Float32Array());
        areaKey = "";
        idleDots = [];
        draw();
    }

    const hideElement = (element: Element) => element.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: "forwards" });

    function stop() {
        win.cancelAnimationFrame(frame);
        fades.forEach(fade => fade.cancel());
        fades = [];
    }

    /** Filters out things like buttons that only show up on hover. The message itself is transparent at this point */
    function isVisibleInside(message: Element, element: Element) {
        for (let current: Element | null = element; current && current !== message; current = current.parentElement) {
            if (win.getComputedStyle(current).opacity === "0") return false;
        }
        return element.checkVisibility({ visibilityProperty: true });
    }

    /** Draws a message onto a hidden canvas to find out which pixels its letters cover, from left to right and line by line */
    function sampleMessage({ element, top, bottom }: RevealedMessage, keep: number) {
        const rect = element.getBoundingClientRect();
        const width = Math.ceil(rect.width);
        const height = Math.ceil(rect.height);
        // Messages can be a lot longer than what is visible of them
        const from = Math.max(0, Math.floor(bounds.clip.top - top));
        const to = Math.min(height, Math.ceil(bounds.clip.bottom - top));
        if (!width || to <= from || bottom < bounds.clip.top) return [];

        buffer.canvas.width = width;
        buffer.canvas.height = to - from;
        buffer.translate(-rect.left, -rect.top - from);

        for (const media of element.querySelectorAll("img, video, canvas")) {
            const area = media.getBoundingClientRect();
            // Sparse, since these are areas rather than thin letters
            for (let i = 0; i < area.width * area.height / 30; i++)
                buffer.fillRect(area.left + Math.random() * area.width, area.top + Math.random() * area.height, 1, 1);
        }

        const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode as Text;
            const parent = node.parentElement!;
            if (!node.data.trim() || !isVisibleInside(element, parent)) continue;

            const style = win.getComputedStyle(parent);
            buffer.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const ascent = buffer.measureText("x").fontBoundingBoxAscent;

            range.selectNodeContents(node);
            const lines = range.getClientRects();
            if (lines.length === 1) {
                buffer.fillText(node.data, lines[0].left, lines[0].top + ascent);
                continue;
            }

            for (const word of node.data.matchAll(/\S+/g)) {
                range.setStart(node, word.index);
                range.setEnd(node, word.index + word[0].length);
                const area = range.getClientRects()[0];
                if (!area || area.top > bounds.y + bounds.clip.bottom) break;
                if (area.bottom >= bounds.y + bounds.clip.top) buffer.fillText(word[0], area.left, area.top + ascent);
            }
        }

        const pixels = buffer.getImageData(0, 0, width, to - from).data;
        const offsetX = rect.left - bounds.x;
        const offsetY = top + from;
        const targets: [number, number][] = [];
        for (let band = 0; band < to - from; band += LINE_HEIGHT) {
            const bandEnd = Math.min(to - from, band + LINE_HEIGHT);
            for (let x = 0; x < width; x++) {
                for (let y = band; y < bandEnd; y++) {
                    // Picked randomly, since taking every nth pixel would leave visible patterns in the letters
                    if (pixels[(y * width + x) * 4 + 3] > 100 && Math.random() < keep)
                        targets.push([x + offsetX + 0.5, y + offsetY + 0.5]);
                }
            }
        }
        return targets;
    }

    /** Matches the dots that currently cover a message with the pixels of its letters */
    function matchDots(message: RevealedMessage, sources: IdleDot[], targets: [number, number][]) {
        // Both are in reading order, so matching them by position keeps every dot close to where it already is
        const time = getTime();
        const sorted = sources.map(dot => {
            const { area, random } = dot;
            // Has to match the vertex shader
            const life = Math.floor(time / (0.9 + random[2] * 1.5) + random[3]);
            const x = area.x + (random[0] + life * 0.7548777) % 1 * area.width;
            const y = area.y + (random[1] + life * 0.5698403) % 1 * area.height;
            return { dot, order: Math.floor((y - message.top) / LINE_HEIGHT) * 10_000 + x };
        }).sort((a, b) => a.order - b.order);

        const bend = () => (Math.random() - 0.5) * 50;
        const isLeftOver = sorted.length > targets.length;
        const count = Math.max(sorted.length, targets.length);
        const data = new Float32Array(count * FLOATS_PER_DOT);
        // Spreads the shorter one of both evenly over the longer one
        for (let i = 0, used = -1; i < count; i++) {
            const source = sorted[Math.floor(i / count * sorted.length)]?.dot;
            const targetIndex = Math.floor(i / count * targets.length);
            const target = targets[targetIndex];

            if (isLeftOver) {
                const isNew = target != null && targetIndex !== used;
                used = targetIndex;
                writeDot(data, i, source, target ?? [0, 0], message.delay, bend(), isNew ? DotKind.Normal : DotKind.Leftover);
            } else {
                const sourceIndex = Math.floor(i / count * sorted.length);
                const isNew = source != null && sourceIndex !== used;
                used = sourceIndex;
                const area = source?.area ?? { x: target[0] - 20, y: target[1] - 20, width: 40, height: 40, message: "", messageTop: 0 };
                writeDot(data, i, isNew ? source : createDot(area), target, message.delay, bend(), isNew ? DotKind.Normal : DotKind.Extra);
            }
        }
        return data;
    }

    function animateReveal(messages: RevealedMessage[], chunks: Float32Array[], onDone: () => void) {
        const data = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
        let offset = 0;
        for (const chunk of chunks) {
            data.set(chunk, offset);
            offset += chunk.length;
        }
        renderer?.upload(data);

        // These run on the compositor, so they stay smooth even while Discord is busy
        fades.forEach(fade => fade.cancel());
        fades = messages.map(({ element, delay }) => element.animate(
            [{ opacity: 0 }, { opacity: 1 }],
            { delay: (delay + TRAVEL_DURATION * 0.85) * 1000, duration: FADE_DURATION * 1000, fill: "backwards", easing: "ease-out" }
        ));

        const revealTime = getTime();
        const [reference] = messages;
        (function loop() {
            if (getTime() - revealTime > WAVE_DURATION + TRAVEL_DURATION + FADE_DURATION) {
                fades = [];
                clear();
                onDone();
                return;
            }

            // Follow along if the chat scrolls or shifts
            const shift = reference ? reference.element.getBoundingClientRect().top - root.getBoundingClientRect().top - reference.top : 0;
            draw(revealTime, shift);
            frame = win.requestAnimationFrame(loop);
        })();
    }

    return {
        /** Starts covering the hidden messages */
        hide() {
            stop();
            areaKey = "";
            let lastMeasure = -Infinity;
            (function loop() {
                const now = win.performance.now();
                if (now - lastMeasure >= MEASURE_INTERVAL) {
                    lastMeasure = now;
                    updateIdleDots();
                }
                draw();
                frame = win.requestAnimationFrame(loop);
            })();
        },

        /** Keeps the dots moving where they are, while the hidden messages are being replaced */
        freeze() {
            win.cancelAnimationFrame(frame);
            (function loop() {
                draw();
                frame = win.requestAnimationFrame(loop);
            })();
        },

        /** Hides messages that were already rendered until the reveal starts */
        conceal(messages: Element[]) {
            if (!renderer || reducedMotion) return;
            for (const message of messages)
                fades.push(...Array.from(message.querySelectorAll(MESSAGE_SELECTOR), hideElement));
        },

        /**
         * Call this once the actual messages were rendered, before the browser paints them
         * @param origin Where the reveal spreads out from, relative to the window
         * @param onDone Called once all messages are visible. Not called if the messages are hidden again before that
         */
        reveal(origin: { x: number; y: number; }, onDone: () => void) {
            win.cancelAnimationFrame(frame);
            const concealed = fades;

            bounds = measureBounds();
            const originX = origin.x - bounds.x;
            const originY = origin.y - bounds.y;
            const maxDistance = Math.hypot(bounds.width, bounds.height) || 1;

            const messages: RevealedMessage[] = [];
            for (const element of root.querySelectorAll<HTMLElement>(MESSAGE_SELECTOR)) {
                const rect = element.getBoundingClientRect();
                const top = rect.top - bounds.y;
                const bottom = rect.bottom - bounds.y;
                if (!rect.height || bottom < bounds.clip.top || top > bounds.clip.bottom) continue;

                const nearestX = Math.min(Math.max(originX, rect.left - bounds.x), rect.right - bounds.x);
                const distance = Math.hypot(nearestX - originX, (top + bottom) / 2 - originY);
                messages.push({ element, top, bottom, delay: Math.min(1, distance / maxDistance) * WAVE_DURATION });
            }

            if (reducedMotion || !renderer) {
                concealed.forEach(fade => fade.cancel());
                clear();
                fades = messages.map(({ element }) => element.animate([{ opacity: 0 }, { opacity: 1 }], 200));
                onDone();
                return;
            }

            // Includes messages that weren't concealed yet, because they only moved into view meanwhile
            fades = messages.map(({ element }) => hideElement(element));
            concealed.forEach(fade => fade.cancel());

            const dotsByMessage = Map.groupBy(idleDots, dot => dot.area.message);
            const textArea = new Set(idleDots.map(dot => dot.area)).values().reduce((sum, area) => sum + area.width * area.height, 0);
            const keep = Math.min(1, MAX_REVEAL_DOTS / (textArea * LETTER_COVERAGE || 1));

            const chunks: Float32Array[] = [];
            let next = 0;
            (function prepare() {
                const start = win.performance.now();
                while (next < messages.length && win.performance.now() - start < FRAME_BUDGET) {
                    const message = messages[next++];
                    // The size of messages changes a bit once they are revealed, which moves the ones above
                    const top = message.element.getBoundingClientRect().top - bounds.y;
                    message.bottom += top - message.top;
                    message.top = top;

                    const targets = sampleMessage(message, keep);
                    const sources = (dotsByMessage.get(getKey(message.element)) ?? []).map(({ area, random }) => ({
                        area: { ...area, y: area.y + top - area.messageTop },
                        random
                    }));
                    if (sources.length || targets.length) chunks.push(matchDots(message, sources, targets));
                }

                if (next < messages.length) {
                    draw();
                    frame = win.requestAnimationFrame(prepare);
                } else {
                    animateReveal(messages, chunks, onDone);
                }
            })();
        },

        destroy() {
            stop();
            renderer?.destroy();
        }
    };
}
