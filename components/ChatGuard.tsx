/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { managedStyleRootNode } from "@api/Styles";
import ErrorBoundary from "@components/ErrorBoundary";
import { Heading } from "@components/Heading";
import { classNameToSelector, createAndAppendStyle } from "@utils/css";
import { Logger } from "@utils/Logger";
import type { Channel } from "@vencord/discord-types";
import { findCssClassesLazy } from "@webpack";
import { AccessibilityStore, useEffect, useLayoutEffect, useRef, useState } from "@webpack/common";
import type { ComponentType, FocusEvent, ReactNode } from "react";

import { createParticles } from "../particles";
import { renderWaiting } from "../revealQueue";
import { unlock, useHasLock, useLockState } from "../store";
import { cl } from "../utils";
import { Spoiler } from "./HiddenMessage";
import { LockIcon } from "./LockIcon";
import { UnlockForm } from "./UnlockForm";

/** Has to match the duration of the popup-leave animation */
const POPUP_LEAVE_DURATION = 350;

const logger = new Logger("LockChats");

const MessageClasses = findCssClassesLazy("messageListItem", "systemMessage");
const ReplyClasses = findCssClassesLazy("repliedTextPreview", "repliedTextContent");

let hasStyle = false;

/**
 * Hides what isn't covered by the message patches.
 * This can't be in the stylesheet, because it needs the exact class names: with selectors like [class*="systemMessage"],
 * the browser would have to check every single element of the chat again whenever it gets unlocked.
 */
function addStyle() {
    if (hasStyle) return;
    hasStyle = true;

    try {
        const hiddenChat = `.${cl("chat")}[aria-hidden="true"]`;
        const { systemMessage } = MessageClasses;
        const { repliedTextContent } = ReplyClasses;
        createAndAppendStyle("vc-lockchats-style", managedStyleRootNode).textContent = [
            systemMessage && `${hiddenChat} ${classNameToSelector(systemMessage)} { filter: blur(8px); }`,
            // Replies to polls show the question outside of the message content
            repliedTextContent && `${hiddenChat} ${classNameToSelector(repliedTextContent)}:not([id^="message-content-"]) { visibility: hidden; }`
        ].filter(Boolean).join("\n");
    } catch (e) {
        logger.error("Failed to find the classes of system messages and replies", e);
    }
}

const UnlockPopup = ErrorBoundary.wrap(({ channelId }: { channelId: string; }) => (
    <>
        <Heading tag="h3" className={cl("popup-title")}>
            <LockIcon className={cl("popup-icon")} /> Unlock this chat?
        </Heading>
        <UnlockForm submitText="Unlock" onSuccess={() => unlock(channelId)} />
    </>
));

interface LockableChatProps {
    channelId: string;
    isLocked: boolean;
    cover?: ReactNode;
    children: ReactNode;
}

function LockableChat({ channelId, isLocked, cover, children }: LockableChatProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const chatRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const popupRef = useRef<HTMLDivElement>(null);
    const particles = useRef<ReturnType<typeof createParticles>>(null);

    // Stays true for a moment after unlocking, until the actual messages are rendered
    const [isWaiting, setIsWaiting] = useState(isLocked);
    if (isLocked && !isWaiting) setIsWaiting(true);
    const isHidden = isLocked || isWaiting;

    const wasHidden = useRef(false);
    const popupPosition = useRef({ x: 0, y: 0 });
    // The popup stays around for its leave animation
    const [hasPopup, setHasPopup] = useState(isLocked);
    if (isLocked && !hasPopup) setHasPopup(true);

    useLayoutEffect(() => {
        addStyle();
        particles.current = createParticles(rootRef.current!, canvasRef.current!, AccessibilityStore.useReducedMotion);
        return () => particles.current?.destroy();
    }, []);

    useLayoutEffect(() => {
        if (isHidden) particles.current!.hide();
        else if (wasHidden.current) particles.current!.reveal(popupPosition.current, () => renderWaiting(chatRef.current!, { onlyVisible: false }));
        wasHidden.current = isHidden;
    }, [isHidden]);

    useLayoutEffect(() => {
        if (isLocked || !popupRef.current) return;
        // The popup may be gone by the time the messages are rendered
        const { left, top, width, height } = popupRef.current.getBoundingClientRect();
        popupPosition.current = { x: left + width / 2, y: top + height / 2 };

        particles.current!.freeze();
        return renderWaiting(chatRef.current!, {
            onlyVisible: true,
            onRender: messages => particles.current!.conceal(messages),
            onDone: () => setIsWaiting(false)
        });
    }, [isLocked]);

    useEffect(() => {
        if (isLocked) return;
        const timeout = setTimeout(() => setHasPopup(false), POPUP_LEAVE_DURATION);
        return () => clearTimeout(timeout);
    }, [isLocked]);

    // Together with the canvas on top, this keeps the messages from being interacted with.
    // The inert attribute would do the same, but makes the browser recalculate the styles of the whole chat
    function onFocus(event: FocusEvent<HTMLElement>) {
        if (!isHidden) return;
        event.target.blur();
        popupRef.current?.querySelector("input")?.focus();
    }

    return (
        <div ref={rootRef} className={cl("guard")}>
            <div ref={chatRef} className={cl("chat")} aria-hidden={isHidden} onFocusCapture={onFocus}>
                {isHidden && cover ? cover : children}
            </div>
            <canvas
                ref={canvasRef}
                className={cl("dots")}
                style={{ pointerEvents: isHidden ? "auto" : "none" }}
                aria-hidden="true"
            />
            {hasPopup && (
                <div
                    ref={popupRef}
                    className={cl("popup", { "popup-leaving": !isLocked })}
                    role="dialog"
                    aria-label="Unlock this chat?"
                >
                    <UnlockPopup channelId={channelId} />
                </div>
            )}
        </div>
    );
}

interface ChatGuardProps {
    lockChatsComponent: ComponentType<any>;
    /** Shown in place of the chat while it is locked, for chats that don't hide their own messages */
    lockChatsCover?: ReactNode;
    channel?: Channel;
}

/** Wraps a Discord chat component to cover its messages while the chat is locked */
export function ChatGuard({ lockChatsComponent: Chat, lockChatsCover, ...props }: ChatGuardProps) {
    const channelId = props.channel?.id;
    const state = useLockState(channelId);
    const hasLock = useHasLock(channelId);

    if (state === "loading") return null;

    const chat = <Chat {...props} />;
    if (!channelId || !hasLock) return chat;

    return (
        <LockableChat key={channelId} channelId={channelId} isLocked={state === "locked"} cover={lockChatsCover}>
            {chat}
        </LockableChat>
    );
}

const FAKE_POSTS = [
    ["some post title here", "a preview of the first message that is not actually there"],
    ["another title", "short preview"],
    ["a much longer title for this post", "and some more text that never existed in the first place"],
    ["title number four", "the last few words of nothing in particular"],
    ["one more", "just enough text to fill up the line and look like a post"],
    ["the final title", "nothing to see here"]
];

/** The post list of a forum shows titles and previews in too many places to hide, so it isn't rendered at all */
export function ForumGuard(props: ChatGuardProps) {
    return (
        <ChatGuard
            {...props}
            lockChatsCover={
                <div className={cl("posts")}>
                    {FAKE_POSTS.map(([title, preview], i) => (
                        <div key={title} className={cl("post")}>
                            <Heading><Spoiler text={title} seed={String(i + 1)} /></Heading>
                            <Spoiler text={preview} seed={String(i + 100)} />
                        </div>
                    ))}
                </div>
            }
        />
    );
}
