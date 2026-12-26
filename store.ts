/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import * as DataStore from "@api/DataStore";
import { Logger } from "@utils/Logger";
import { ChannelStore, React, showToast } from "@webpack/common";

import { createSecret, getCooldown, matchesSecret, SecretKind, StoredSecret } from "./crypto";
import { requestHello } from "./hello";

// Kept out of the plugin settings on purpose, so that it is never part of settings exports or cloud sync
const DATA_KEY = "LockChats_data";

const logger = new Logger("LockChats");

export interface UnlockMethod {
    secret: StoredSecret | null;
    hello: boolean;
}

interface LockData {
    /** Null until the user has completed the setup */
    method: UnlockMethod | null;
    lockedIds: string[];
    /** Consecutive wrong attempts. Persisted so that reloading Discord doesn't reset the cooldown */
    failures: number;
    blockedUntil: number;
}

export type LockState = "loading" | "locked" | "open";

let data: LockData = { method: null, lockedIds: [], failures: 0, blockedUntil: 0 };
let status: "loading" | "ready" | "failed" = "loading";
const unlockedIds = new Set<string>();
const listeners = new Set<() => void>();

function emitChange() {
    listeners.forEach(listener => listener());
}

async function updateData(changes: Partial<LockData>) {
    // Never overwrite data that we failed to read
    if (status !== "ready") throw new Error("LockChats data is not loaded");

    data = { ...data, ...changes };
    emitChange();
    await DataStore.set(DATA_KEY, data);
}

export async function loadData() {
    try {
        data = { ...data, ...await DataStore.get<LockData>(DATA_KEY) };
        status = "ready";
    } catch (e) {
        status = "failed";
        logger.error("Failed to load data", e);
        showToast({ text: "LockChats failed to load. Your chats are not locked!", variant: "critical" });
    }
    emitChange();
}

export function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
}

/** The id of the lock that applies to a channel, if any. Threads and forum posts share the lock of their parent */
function getLockId(channelId: string) {
    const { lockedIds } = data;
    if (!lockedIds.length) return null;
    if (lockedIds.includes(channelId)) return channelId;

    const channel = ChannelStore.getChannel(channelId);
    return channel?.isThread() && lockedIds.includes(channel.parent_id) ? channel.parent_id : null;
}

export function getLockState(channelId: string | null | undefined): LockState {
    if (status === "loading") return "loading";
    if (!channelId) return "open";

    const lockId = getLockId(channelId);
    return lockId == null || unlockedIds.has(lockId) ? "open" : "locked";
}

export function useLockState(channelId: string | null | undefined) {
    return React.useSyncExternalStore(subscribe, () => getLockState(channelId));
}

/** Whether the channel has a lock, no matter if it is currently unlocked */
export function useHasLock(channelId: string | null | undefined) {
    return React.useSyncExternalStore(subscribe, () => channelId != null && getLockId(channelId) != null);
}

export function useLockData() {
    return React.useSyncExternalStore(subscribe, () => data);
}

export const getUnlockMethod = () => data.method;
export const isDataReady = () => status === "ready";
export const hasOwnLock = (channelId: string) => data.lockedIds.includes(channelId);
export const hasUnlockedChats = () => unlockedIds.size > 0;

export async function addLock(channelId: string) {
    if (!hasOwnLock(channelId))
        await updateData({ lockedIds: [...data.lockedIds, channelId] });
}

export async function removeLock(channelId: string) {
    unlockedIds.delete(channelId);
    await updateData({ lockedIds: data.lockedIds.filter(id => id !== channelId) });
}

export async function removeAllLocks() {
    unlockedIds.clear();
    await updateData({ lockedIds: [] });
}

export function unlock(channelId: string) {
    const lockId = getLockId(channelId);
    if (lockId == null) return;

    unlockedIds.add(lockId);
    emitChange();
}

export function relockChat(channelId: string) {
    if (unlockedIds.delete(channelId)) emitChange();
}

/** Locks everything again, optionally except for the chat the given channel belongs to */
export function relock(exceptChannelId?: string | null) {
    const keep = exceptChannelId ? getLockId(exceptChannelId) : null;

    let changed = false;
    for (const id of unlockedIds) {
        if (id === keep) continue;
        unlockedIds.delete(id);
        changed = true;
    }
    if (changed) emitChange();
}

export async function setUnlockMethod(input: { kind: SecretKind; value: string; } | null, hello: boolean) {
    const secret = input && await createSecret(input.kind, input.value);
    await updateData({ method: { secret, hello }, failures: 0, blockedUntil: 0 });
}

function getCooldownMessage() {
    const seconds = Math.ceil((data.blockedUntil - Date.now()) / 1000);
    if (seconds <= 0) return null;

    return `Too many wrong attempts. Try again in ${seconds < 60 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`}.`;
}

/** Resolves to null if the input is correct, otherwise to the reason why it was rejected */
export async function verifySecret(input: string): Promise<string | null> {
    const secret = data.method?.secret;
    if (!secret) return "No PIN or password is set up.";

    const cooldown = getCooldownMessage();
    if (cooldown) return cooldown;

    if (await matchesSecret(secret, input)) {
        if (data.failures) await updateData({ failures: 0, blockedUntil: 0 });
        return null;
    }

    const failures = data.failures + 1;
    await updateData({ failures, blockedUntil: Date.now() + getCooldown(failures) });
    return getCooldownMessage() ?? (secret.kind === "pin" ? "Wrong PIN." : "Wrong password.");
}

/** Resolves to null once verified, otherwise to the reason why not */
export async function verifyHello(): Promise<string | null> {
    if (!data.method?.hello) return "Windows Hello is not enabled.";
    return requestHello();
}
