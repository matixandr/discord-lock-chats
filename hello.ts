/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { PluginNative } from "@utils/types";

// Undefined on the web, where there is no main process
const Native = VencordNative.pluginHelpers.LockChats as PluginNative<typeof import("./native")> | undefined;

let availability: Promise<string> | undefined;

/** Resolves to null if Windows Hello can be used, otherwise to the reason why not */
export async function getHelloProblem(): Promise<string | null> {
    if (!Native) return "Windows Hello needs the Discord desktop app.";

    const result = await (availability ??= Native.checkHello());
    if (result === "Available") return null;

    // Hello may get set up or plugged in later on, so only remember positive results
    availability = undefined;

    switch (result) {
        case "Unsupported":
            return "Windows Hello is only available on Windows.";
        case "DeviceNotPresent":
        case "NotConfiguredForUser":
            return "Set up Windows Hello in the Windows settings first.";
        case "DisabledByPolicy":
            return "Windows Hello is disabled by your organisation.";
        case "DeviceBusy":
            return "Windows Hello is busy, try again in a moment.";
        default:
            return "Windows Hello could not be reached.";
    }
}

/** Shows the Windows Hello prompt. Resolves to null once verified, otherwise to the reason why not */
export async function requestHello(): Promise<string | null> {
    if (!Native) return "Windows Hello needs the Discord desktop app.";

    switch (await Native.verifyHello()) {
        case "Verified":
            return null;
        case "Canceled":
            return "Windows Hello was cancelled.";
        case "RetriesExhausted":
            return "Too many failed Windows Hello attempts.";
        case "DeviceBusy":
            return "Windows Hello is busy, try again in a moment.";
        case "DeviceNotPresent":
        case "NotConfiguredForUser":
            return "Windows Hello is not set up on this PC.";
        case "DisabledByPolicy":
            return "Windows Hello is disabled by your organisation.";
        default:
            return "Windows Hello could not be reached.";
    }
}
