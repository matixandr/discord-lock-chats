/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import "./styles.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import type { Channel, Message } from "@vencord/discord-types";
import { ChannelType } from "@vencord/discord-types/enums";
import { Menu, showToast } from "@webpack/common";
import type { ReactNode } from "react";

import { onAckDisabled, shouldHoldAck, updateHeldAcks } from "./acks";
import { requireAuth } from "./components/AuthModal";
import { ChatGuard, ForumGuard } from "./components/ChatGuard";
import { MessageAccessories, MessageContent } from "./components/HiddenMessage";
import { SettingsPanel } from "./components/SettingsPanel";
import { changeUnlockMethod, openSetupModal } from "./components/SetupModal";
import { addLock, getLockState, getUnlockMethod, hasOwnLock, hasUnlockedChats, isDataReady, loadData, relock, relockChat, removeLock, subscribe } from "./store";

const settings = definePluginSettings({
    panel: {
        type: OptionType.COMPONENT,
        component: SettingsPanel
    },
    relockOnLeave: {
        type: OptionType.BOOLEAN,
        description: "Lock a chat again as soon as you switch to another one",
        default: true
    },
    relockOnBlur: {
        type: OptionType.BOOLEAN,
        description: "Lock all chats again when the Discord window loses focus",
        default: false
    },
    relockAfterMinutes: {
        type: OptionType.SLIDER,
        description: "Lock all chats again after this many minutes without any input (0 to disable)",
        markers: [0, 1, 5, 10, 15, 30, 60],
        default: 5,
        stickToMarkers: true
    },
    hideNotifications: {
        type: OptionType.BOOLEAN,
        description: "Hide the sender and content in desktop notifications from locked chats",
        default: true
    }
});

const ACTIVITY_EVENTS = ["mousemove", "mousedown", "wheel", "keydown"] as const;
const IDLE_CHECK_INTERVAL = 5_000;

let lastActivity = 0;
let idleTimer: ReturnType<typeof setInterval> | undefined;
let unsubscribe: (() => void) | undefined;

function onActivity() {
    // Input only counts if it arrives in time. Otherwise, waking the PC up from sleep with
    // the mouse would keep the chats unlocked if it happens before the next timer tick
    checkIdle();
    lastActivity = Date.now();
}

function checkIdle() {
    const minutes = settings.store.relockAfterMinutes;
    if (minutes > 0 && hasUnlockedChats() && Date.now() - lastActivity >= minutes * 60_000) relock();
}

function onBlur() {
    if (settings.store.relockOnBlur) relock();
}

async function lockChat(channelId: string) {
    try {
        await addLock(channelId);
        showToast({ text: "Chat locked", variant: "success" });
    } catch {
        showToast({ text: "Failed to lock the chat", variant: "critical" });
    }
}

const patchContextMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!channel || channel.type === ChannelType.GUILD_CATEGORY || !isDataReady()) return;
    const { id } = channel;

    if (!hasOwnLock(id)) {
        children.push(
            <Menu.MenuGroup>
                <Menu.MenuItem
                    id="vc-lockchats-lock"
                    label="Lock Chat"
                    action={() => getUnlockMethod() ? lockChat(id) : openSetupModal(() => lockChat(id))}
                />
            </Menu.MenuGroup>
        );
        return;
    }

    children.push(
        <Menu.MenuGroup>
            {getLockState(id) === "open" && (
                <Menu.MenuItem
                    id="vc-lockchats-relock"
                    label="Lock Chat Now"
                    action={() => relockChat(id)}
                />
            )}
            <Menu.MenuItem
                id="vc-lockchats-remove"
                label="Remove Chat Lock"
                color="danger"
                action={() => requireAuth("Remove chat lock", () => removeLock(id))}
            />
        </Menu.MenuGroup>
    );
};

interface NotificationContent {
    icon?: string | null;
    title: string;
    body: string;
    emoji?: unknown;
}

function shouldHideNotification(channelId: string) {
    return settings.store.hideNotifications && getLockState(channelId) !== "open";
}

export default definePlugin({
    name: "LockChats",
    description: "Lock individual chats behind a PIN, a password or Windows Hello",
    tags: ["Privacy", "Chat"],
    searchTerms: ["password", "pin", "biometrics", "fingerprint", "passcode"],
    authors: [{ name: "matixandr", id: 0n }],
    settings,

    patches: [
        {
            // Chat component used by text channels, DMs, threads, voice channel chats and popouts
            find: "announcementComposerEnabled:",
            replacement: {
                match: /\(0,(\i)\.jsx\)\((\i),\{(?=channel:\i,restrictedPreview:)/,
                replace: "(0,$1.jsx)($self.ChatGuard,{lockChatsComponent:$2,"
            }
        },
        {
            // Post list of forum and media channels
            find: "Missing channel in Channel.renderChat",
            replacement: {
                match: /\(0,(\i)\.jsx\)\((\i),\{(?=channel:\i,guild:\i,sidebarState:)/,
                replace: "(0,$1.jsx)($self.ForumGuard,{lockChatsComponent:$2,"
            }
        },
        {
            // Message text, which is also shown in search results, pins and the inbox
            find: ".SEND_FAILED,",
            replacement: {
                match: /(\i)\?\?(\i\((\i),\i\))(?=,\(0,\i\.jsx\)\(\i\.\i,\{message:)/,
                replace: "$self.renderContent($3,()=>$1??$2)"
            }
        },
        {
            // Attachments, embeds, stickers, polls, etc. of the same messages
            find: "}renderStickersAccessories(",
            replacement: {
                match: /render\(\)\{(?=let\{className:\i,message:\i,poll:\i,)/,
                replace: "render(){return $self.renderAccessories(this.props.message,()=>this.lockChatsRender())}lockChatsRender(){"
            }
        },
        {
            // Don't mark locked chats as read
            find: 'type:"ENABLE_AUTOMATIC_ACK"',
            replacement: {
                match: /function\((\i),(\i)\)\{(?=\i\.\i\.dispatch\(\{type:"ENABLE_AUTOMATIC_ACK")/,
                replace: "$&if($self.shouldHoldAck($1,$2))return;"
            }
        },
        {
            find: '="NotificationStore"',
            replacement: [
                {
                    match: /(let\{icon:\i,title:\i,body:\i,emoji:\i\}=)(\(0,\i\.\i\)\((\i),\i,\i\))/,
                    replace: "$1$self.filterNotification($3.id,$2)"
                },
                {
                    // Used by the OS to show who sent the message
                    match: /messageRecord:(\i)(?=,fallbackDeepLink:)/,
                    replace: "messageRecord:$self.shouldHideNotification($1.channel_id)?null:$1"
                }
            ]
        }
    ],

    ChatGuard,
    ForumGuard,
    shouldHoldAck,
    shouldHideNotification,

    renderContent(message: Message, render: () => ReactNode) {
        return <MessageContent message={message} render={render} />;
    },

    renderAccessories(message: Message, render: () => ReactNode) {
        return <MessageAccessories message={message} render={render} />;
    },

    filterNotification(channelId: string, content: NotificationContent): NotificationContent {
        if (!shouldHideNotification(channelId)) return content;
        return { icon: null, title: "Locked chat", body: "You have a new message", emoji: null };
    },

    contextMenus: {
        "channel-context": patchContextMenu,
        "thread-context": patchContextMenu,
        "gdm-context": patchContextMenu,
        "user-context": patchContextMenu
    },

    toolboxActions: {
        "Lock All Chats Now": () => relock(),
        "Change Unlock Method": changeUnlockMethod
    },

    flux: {
        CHANNEL_SELECT({ channelId }: { channelId: string | null; }) {
            if (settings.store.relockOnLeave) relock(channelId);
        },
        DISABLE_AUTOMATIC_ACK: onAckDisabled
    },

    start() {
        unsubscribe = subscribe(updateHeldAcks);
        loadData();

        lastActivity = Date.now();
        ACTIVITY_EVENTS.forEach(event => window.addEventListener(event, onActivity, { capture: true, passive: true }));
        window.addEventListener("blur", onBlur);
        idleTimer = setInterval(checkIdle, IDLE_CHECK_INTERVAL);
    },

    stop() {
        ACTIVITY_EVENTS.forEach(event => window.removeEventListener(event, onActivity, { capture: true }));
        window.removeEventListener("blur", onBlur);
        clearInterval(idleTimer);
        relock();
        unsubscribe?.();
    }
});
