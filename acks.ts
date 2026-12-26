/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { FluxDispatcher } from "@webpack/common";

import { getLockState } from "./store";

// Discord marks a chat as read for as long as it is open in some window.
// Since locked chats are open but not readable, hold that back until they are unlocked.

interface ChatView {
    channelId: string;
    windowId: string;
    isHeld: boolean;
}

interface AckEvent {
    channelId: string;
    windowId: string;
    /** Set on events that were sent by this file */
    fromLockChats?: boolean;
}

const views = new Map<string, ChatView>();
const getKey = (channelId: string, windowId: string) => `${channelId}:${windowId}`;

/** Returns whether Discord should not start marking the chat as read yet */
export function shouldHoldAck(channelId: string, windowId: string) {
    const isHeld = getLockState(channelId) !== "open";
    views.set(getKey(channelId, windowId), { channelId, windowId, isHeld });
    return isHeld;
}

export function onAckDisabled({ channelId, windowId, fromLockChats }: AckEvent) {
    if (!fromLockChats) views.delete(getKey(channelId, windowId));
}

export function updateHeldAcks() {
    for (const view of views.values()) {
        const { channelId, windowId } = view;
        const shouldHold = getLockState(channelId) !== "open";
        if (shouldHold === view.isHeld) continue;

        view.isHeld = shouldHold;
        FluxDispatcher.dispatch({
            type: shouldHold ? "DISABLE_AUTOMATIC_ACK" : "ENABLE_AUTOMATIC_ACK",
            channelId,
            windowId,
            fromLockChats: true
        });
    }
}
