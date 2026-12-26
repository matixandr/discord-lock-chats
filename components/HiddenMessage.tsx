/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import type { Message } from "@vencord/discord-types";
import type { ReactNode, Ref } from "react";

import { useHiddenMessage } from "../revealQueue";
import { cl } from "../utils";
import { LockIcon } from "./LockIcon";

const LETTERS = "etaoinshrdlucmfwyp";
const MAX_LENGTH = 2000;
const MAX_MEDIA_WIDTH = 400;
const MAX_MEDIA_HEIGHT = 300;

/** Random letters that take up about as much space as the text does. The actual text can't be recovered from them */
function scramble(text: string, seed: string) {
    let state = Number(seed.slice(-9)) || 1;
    const random = () => (state = state * 48271 % 2147483647) / 2147483647;

    return text
        .slice(0, MAX_LENGTH)
        // Mentions, emojis and timestamps are a lot shorter once rendered
        .replace(/<[^<>\s]+>/g, "xxxxxx")
        .replace(/[*_~|`#>]+/g, "")
        .replace(/\S+/g, word => {
            const length = Math.max(1, Math.min(60, word.length + Math.round(random() * 2 - 1)));
            return Array.from({ length }, () => LETTERS[Math.floor(random() * LETTERS.length)]).join("");
        });
}

export function Spoiler({ text, seed, ref }: { text: string; seed: string; ref?: Ref<HTMLElement>; }) {
    return <span ref={ref} className={cl("spoiler")}>{scramble(text, seed)}</span>;
}

interface HiddenMessageProps {
    message: Message;
    render(): ReactNode;
}

export function MessageContent({ message, render }: HiddenMessageProps) {
    const { isHidden, placeholderRef } = useHiddenMessage(message.channel_id);
    if (!isHidden) return render();

    // The stylesheet picks one of them. Dots are only drawn inside of the chat itself
    return (
        <>
            <Spoiler ref={placeholderRef} text={message.content} seed={message.id} />
            <span className={cl("message")}>
                <LockIcon /> Message from a locked chat
            </span>
        </>
    );
}

export function MessageAccessories({ message, render }: HiddenMessageProps) {
    const { isHidden, placeholderRef } = useHiddenMessage(message.channel_id);
    if (!isHidden) return render();

    const { attachments, embeds, stickerItems } = message;
    const { width, height } = attachments?.[0] ?? {};
    const scale = width && height ? Math.min(1, MAX_MEDIA_WIDTH / width, MAX_MEDIA_HEIGHT / height) : 1;
    return (
        <div
            ref={placeholderRef as Ref<HTMLDivElement>}
            id={`message-accessories-${message.id}`}
            className={cl("media")}
            // There may still be something small like reactions to show later on
            hidden={!attachments?.length && !embeds?.length && !stickerItems?.length}
            style={width && height
                ? { width: width * scale, height: height * scale }
                : { width: 432, height: attachments?.length ? 74 : 120 }}
        />
    );
}
