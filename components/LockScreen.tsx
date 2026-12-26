/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import ErrorBoundary from "@components/ErrorBoundary";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import type { Channel } from "@vencord/discord-types";
import type { ComponentType, ReactNode } from "react";

import { unlock, useLockState } from "../store";
import { cl } from "../utils";
import { LockIcon } from "./LockIcon";
import { UnlockForm } from "./UnlockForm";

const LockScreen = ErrorBoundary.wrap(({ channelId }: { channelId: string; }) => (
    <div className={cl("screen")}>
        <LockIcon className={cl("screen-icon")} />
        <Heading tag="h2">This chat is locked</Heading>
        <Paragraph className={cl("screen-hint")}>Verify that it's you to see the messages.</Paragraph>
        <UnlockForm submitText="Unlock" onSuccess={() => unlock(channelId)} />
    </div>
));

interface ChatGuardProps {
    lockChatsComponent: ComponentType<any>;
    channel?: Channel;
}

/** Takes the place of a Discord chat component, and only mounts it while the chat is unlocked */
export function ChatGuard({ lockChatsComponent: Chat, ...props }: ChatGuardProps) {
    const channelId = props.channel?.id;
    const state = useLockState(channelId);

    if (state === "loading") return null;
    if (state === "locked") return <LockScreen key={channelId} channelId={channelId!} />;
    return <Chat {...props} />;
}

interface MessageGuardProps {
    channelId: string;
    placeholder?: ReactNode;
    render(): ReactNode;
}

/** Hides parts of messages shown outside of their chat, like in search results, pins or the inbox */
export function MessageGuard({ channelId, placeholder = null, render }: MessageGuardProps) {
    return useLockState(channelId) === "open" ? render() : placeholder;
}

export function LockedMessage() {
    return (
        <span className={cl("message")}>
            <LockIcon /> Message from a locked chat
        </span>
    );
}
