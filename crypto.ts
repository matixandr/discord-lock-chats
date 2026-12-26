/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

export type SecretKind = "pin" | "password";

export interface StoredSecret {
    kind: SecretKind;
    /** Hex encoded random salt */
    salt: string;
    /** Hex encoded PBKDF2-SHA256 output */
    hash: string;
    iterations: number;
}

export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 12;
export const PASSWORD_MIN_LENGTH = 6;

const ITERATIONS = 600_000;
const FREE_ATTEMPTS = 5;
const BASE_COOLDOWN = 30_000;
const MAX_COOLDOWN = 15 * 60_000;

function toHex(bytes: Uint8Array) {
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string) {
    return Uint8Array.from(hex.match(/../g) ?? [], b => parseInt(b, 16));
}

async function derive(input: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(input.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
    return toHex(new Uint8Array(bits));
}

export async function createSecret(kind: SecretKind, input: string): Promise<StoredSecret> {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return { kind, salt: toHex(salt), hash: await derive(input, salt, ITERATIONS), iterations: ITERATIONS };
}

export async function matchesSecret(secret: StoredSecret, input: string) {
    return await derive(input, fromHex(secret.salt), secret.iterations) === secret.hash;
}

/** Returns why the given PIN or password can't be used, or null if it is fine */
export function getSecretProblem(kind: SecretKind, input: string): string | null {
    if (kind === "pin") {
        return new RegExp(`^\\d{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`).test(input)
            ? null
            : `The PIN must be ${PIN_MIN_LENGTH} to ${PIN_MAX_LENGTH} digits long.`;
    }

    return input.length >= PASSWORD_MIN_LENGTH
        ? null
        : `The password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
}

/** How long to refuse further attempts for, after the given number of consecutive wrong ones */
export function getCooldown(failures: number) {
    if (failures < FREE_ATTEMPTS) return 0;
    return Math.min(BASE_COOLDOWN * 2 ** (failures - FREE_ATTEMPTS), MAX_COOLDOWN);
}
