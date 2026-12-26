/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import ErrorBoundary from "@components/ErrorBoundary";
import { Heading } from "@components/Heading";
import type { Channel } from "@vencord/discord-types";
import { AccessibilityStore, useEffect, useLayoutEffect, useRef, useState } from "@webpack/common";
import type { ComponentType, ReactNode } from "react";

import { createParticles } from "../particles";
import { unlock, useHasLock, useLockState } from "../store";
import { cl } from "../utils";
import { Spoiler } from "./HiddenMessage";
import { LockIcon } from "./LockIcon";
import { UnlockForm } from "./UnlockForm";

/** Has to match the duration of the popup-leave animation */
const POPUP_LEAVE_DURATION = 350;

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
    children: ReactNode;
}

function LockableChat({ channelId, isLocked, children }: LockableChatProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const chatRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const popupRef = useRef<HTMLDivElement>(null);
    const particles = useRef<ReturnType<typeof createParticles>>(null);

    const wasLocked = useRef(false);
    const [isPopupLeaving, setIsPopupLeaving] = useState(false);

    useLayoutEffect(() => {
        particles.current = createParticles(rootRef.current!, canvasRef.current!, AccessibilityStore.useReducedMotion);
        return () => particles.current?.stop();
    }, []);

    useLayoutEffect(() => {
        // Keeps the messages and the text box from being focused, clicked, selected or searched
        chatRef.current!.inert = isLocked;

        if (isLocked) {
            particles.current!.hide();
        } else if (wasLocked.current) {
            const root = rootRef.current!.getBoundingClientRect();
            const popup = popupRef.current?.getBoundingClientRect() ?? root;
            particles.current!.reveal({
                x: popup.left + popup.width / 2 - root.left,
                y: popup.top + popup.height / 2 - root.top
            });
        }
        wasLocked.current = isLocked;
    }, [isLocked]);

    useEffect(() => {
        if (!isLocked) return;
        return () => setIsPopupLeaving(true);
    }, [isLocked]);

    useEffect(() => {
        if (!isPopupLeaving) return;
        const timeout = setTimeout(() => setIsPopupLeaving(false), POPUP_LEAVE_DURATION);
        return () => clearTimeout(timeout);
    }, [isPopupLeaving]);

    return (
        <div ref={rootRef} className={cl("guard", { "guard-locked": isLocked })}>
            <div ref={chatRef} className={cl("chat")}>{children}</div>
            <canvas ref={canvasRef} className={cl("dots")} aria-hidden="true" />
            {(isLocked || isPopupLeaving) && (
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

    const isLocked = state === "locked";
    return (
        <LockableChat key={channelId} channelId={channelId} isLocked={isLocked}>
            {isLocked && lockChatsCover ? lockChatsCover : chat}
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
