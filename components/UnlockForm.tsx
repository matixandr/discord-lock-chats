/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { TextInput, useEffect, useRef, useState } from "@webpack/common";
import type { FormEvent } from "react";

import { PIN_MAX_LENGTH } from "../crypto";
import { useLockData, verifyHello, verifySecret } from "../store";
import { cl } from "../utils";

interface UnlockFormProps {
    submitText: string;
    onSuccess(): void;
}

export function UnlockForm({ submitText, onSuccess }: UnlockFormProps) {
    const { method } = useLockData();
    const [input, setInput] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const inputRef = useRef<HTMLInputElement>(null);
    // The Windows Hello prompt can outlive this form, for example if the user switches chats meanwhile
    const isMounted = useRef(true);

    useEffect(() => {
        isMounted.current = true;
        inputRef.current?.focus();
        return () => void (isMounted.current = false);
    }, []);

    async function attempt(verify: () => Promise<string | null>) {
        if (busy) return;

        setBusy(true);
        setError(null);

        const problem = await verify().catch(() => "Something went wrong. Check the console for details.");
        if (!isMounted.current) return;

        setBusy(false);
        setInput("");

        if (problem) setError(problem);
        else onSuccess();
    }

    function submit(event: FormEvent) {
        event.preventDefault();
        if (input) attempt(() => verifySecret(input));
    }

    const secretKind = method?.secret?.kind;
    const label = secretKind === "pin" ? "PIN" : "Password";

    return (
        <form className={cl("form")} onSubmit={submit}>
            {secretKind && (
                <div className={cl("form-row")}>
                    <TextInput
                        type="password"
                        inputMode={secretKind === "pin" ? "numeric" : undefined}
                        maxLength={secretKind === "pin" ? PIN_MAX_LENGTH : undefined}
                        autoComplete="off"
                        aria-label={label}
                        placeholder={label}
                        inputRef={inputRef}
                        value={input}
                        onChange={setInput}
                    />
                    <Button type="submit" disabled={busy || !input}>{submitText}</Button>
                </div>
            )}
            {method?.hello && (
                <Button
                    type="button"
                    variant={secretKind ? "secondary" : "primary"}
                    disabled={busy}
                    onClick={() => attempt(verifyHello)}
                >
                    Use Windows Hello
                </Button>
            )}
            {error && <Paragraph className={cl("error")} role="alert">{error}</Paragraph>}
        </form>
    );
}
