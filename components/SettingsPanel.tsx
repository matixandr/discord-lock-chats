/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { showToast } from "@webpack/common";

import { relock, removeAllLocks, UnlockMethod, useLockData } from "../store";
import { cl } from "../utils";
import { requireAuth } from "./AuthModal";
import { changeUnlockMethod } from "./SetupModal";

function describeMethod(method: UnlockMethod | null) {
    if (!method) return "not set up yet";

    const secret = method.secret && (method.secret.kind === "pin" ? "PIN" : "password");
    return [secret, method.hello && "Windows Hello"].filter(Boolean).join(" or ");
}

export function SettingsPanel() {
    const { method, lockedIds } = useLockData();

    return (
        <section className={cl("panel")}>
            <Paragraph>Unlock method: {describeMethod(method)}</Paragraph>
            <Paragraph>Locked chats: {lockedIds.length}. Right click a chat to lock it.</Paragraph>
            <div className={cl("panel-buttons")}>
                <Button size="small" onClick={changeUnlockMethod}>
                    {method ? "Change Unlock Method" : "Set Up Unlock Method"}
                </Button>
                <Button size="small" variant="secondary" disabled={!lockedIds.length} onClick={() => relock()}>
                    Lock All Now
                </Button>
                <Button
                    size="small"
                    variant="dangerSecondary"
                    disabled={!lockedIds.length}
                    onClick={() => requireAuth("Remove all chat locks", async () => {
                        await removeAllLocks();
                        showToast({ text: "Removed all chat locks", variant: "success" });
                    })}
                >
                    Remove All Locks
                </Button>
            </div>
        </section>
    );
}
