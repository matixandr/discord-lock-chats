/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { ReactDOM, useLayoutEffect, useRef, useState } from "@webpack/common";

import { useLockState } from "./store";
import { cl } from "./utils";

// Rendering all messages of a chat at once is slow enough to freeze Discord for a moment.
// So once a chat is unlocked, its messages wait in here for the chat to show the visible ones first.

const MESSAGES_PER_FRAME = 2;

const waiting = new Map<HTMLElement, () => void>();

/** Whether to hide a part of a message. The ref needs to be on the element that takes its place meanwhile */
export function useHiddenMessage(channelId: string) {
    const isLocked = useLockState(channelId) !== "open";
    const [isWaiting, setIsWaiting] = useState(isLocked);
    const placeholderRef = useRef<HTMLElement>(null);

    if (isLocked && !isWaiting) setIsWaiting(true);

    useLayoutEffect(() => {
        if (isLocked || !isWaiting) return;

        const placeholder = placeholderRef.current;
        // Search results and the like have no animation to wait for
        if (!placeholder?.closest(`.${cl("chat")}`)) {
            setIsWaiting(false);
            return;
        }

        waiting.set(placeholder, () => setIsWaiting(false));
        return () => void waiting.delete(placeholder);
    }, [isLocked, isWaiting]);

    return { isHidden: isLocked || isWaiting, placeholderRef };
}

/** Groups what is waiting by message, since one can consist of a reply, text and attachments */
function takeWaiting(chat: HTMLElement, shouldTake: (rect: DOMRect) => boolean) {
    const messages = new Map<Element, { top: number; reveals: (() => void)[]; }>();
    for (const [placeholder, reveal] of waiting) {
        if (!chat.contains(placeholder)) continue;

        const element = placeholder.closest("li") ?? placeholder;
        let message = messages.get(element);
        if (!message) {
            const rect = element.getBoundingClientRect();
            if (!shouldTake(rect)) continue;
            messages.set(element, message = { top: rect.top, reveals: [] });
        }
        message.reveals.push(reveal);
        waiting.delete(placeholder);
    }
    return Array.from(messages, ([element, message]) => ({ element, ...message })).sort((a, b) => a.top - b.top);
}

/** Messages change size once they are rendered. Discord corrects the scroll position for that too, but only one frame later */
function keepScrollPosition(chat: HTMLElement, change: () => void) {
    const messages = chat.querySelectorAll("li");
    const { bottom } = chat.parentElement!.getBoundingClientRect();
    const anchor = Array.from(messages).findLast(message => message.getBoundingClientRect().top < bottom);
    const before = anchor?.getBoundingClientRect().bottom;
    change();
    if (!anchor || before == null) return;

    const shift = anchor.getBoundingClientRect().bottom - before;
    if (Math.abs(shift) < 1) return;

    let scroller = anchor.parentElement;
    while (scroller && scroller !== chat && scroller.scrollHeight <= scroller.clientHeight + 1) scroller = scroller.parentElement;
    scroller?.scrollBy({ top: shift, behavior: "instant" });
}

interface RevealOptions {
    /** Only render the messages that are on screen */
    onlyVisible: boolean;
    /** Called right after some messages were rendered, before the browser paints them */
    onRender?(messages: Element[]): void;
    onDone?(): void;
}

/**
 * Renders waiting messages bit by bit, starting at the bottom
 * @returns A function to stop
 */
export function renderWaiting(chat: HTMLElement, { onlyVisible, onRender, onDone }: RevealOptions) {
    const area = chat.parentElement!.getBoundingClientRect();
    const messages = takeWaiting(chat, rect => !onlyVisible || rect.bottom > area.top && rect.top < area.bottom);

    let frame = requestAnimationFrame(function next() {
        const batch = messages.splice(-MESSAGES_PER_FRAME);
        if (!batch.length) {
            onDone?.();
            return;
        }

        keepScrollPosition(chat, () => ReactDOM.flushSync(() => batch.forEach(({ reveals }) => reveals.forEach(reveal => reveal()))));
        onRender?.(batch.map(({ element }) => element));
        frame = requestAnimationFrame(next);
    });

    return () => cancelAnimationFrame(frame);
}
