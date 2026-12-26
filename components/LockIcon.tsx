/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { classes } from "@utils/misc";

import { cl } from "../utils";

export function LockIcon({ className }: { className?: string; }) {
    return (
        <svg className={classes(cl("icon"), className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M7.5 10V7.5a4.5 4.5 0 0 1 9 0V10" stroke="currentColor" strokeWidth="2.5" />
            <rect x="4" y="10" width="16" height="12" rx="3" fill="currentColor" />
        </svg>
    );
}
