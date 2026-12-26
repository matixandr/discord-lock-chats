/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { Button } from "@components/Button";
import { FormSwitch } from "@components/FormSwitch";
import { Paragraph } from "@components/Paragraph";
import { useAwaiter } from "@utils/react";
import type { RenderModalProps } from "@vencord/discord-types";
import { Modal, openModal, TextInput, useState } from "@webpack/common";
import type { FormEvent } from "react";

import { getSecretProblem, PIN_MAX_LENGTH, SecretKind } from "../crypto";
import { getHelloProblem, requestHello } from "../hello";
import { getUnlockMethod, setUnlockMethod } from "../store";
import { cl } from "../utils";
import { requireAuth } from "./AuthModal";

type MethodKind = SecretKind | "hello";

const METHODS: { kind: MethodKind; label: string; }[] = [
    { kind: "pin", label: "PIN" },
    { kind: "password", label: "Password" },
    { kind: "hello", label: "Windows Hello" }
];

interface SetupModalProps {
    modalProps: RenderModalProps;
    onDone?(): void;
}

function SetupModal({ modalProps, onDone }: SetupModalProps) {
    const [kind, setKind] = useState<MethodKind>(() => {
        const method = getUnlockMethod();
        return method?.secret?.kind ?? (method?.hello ? "hello" : "pin");
    });
    const [input, setInput] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [allowHello, setAllowHello] = useState(() => getUnlockMethod()?.hello ?? false);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const [helloProblem, , helloPending] = useAwaiter(getHelloProblem, { fallbackValue: null });
    const helloAvailable = !helloPending && !helloProblem;

    function selectKind(newKind: MethodKind) {
        setKind(newKind);
        setInput("");
        setConfirmation("");
        setError(null);
    }

    async function save(): Promise<string | null> {
        if (kind !== "hello") {
            const problem = getSecretProblem(kind, input);
            if (problem) return problem;
            if (input !== confirmation) return kind === "pin" ? "The PINs don't match." : "The passwords don't match.";
        }

        const useHello = kind === "hello" || (allowHello && helloAvailable);
        if (useHello) {
            // Make sure that it actually works before relying on it
            const problem = await requestHello();
            if (problem) return problem;
        }

        await setUnlockMethod(kind === "hello" ? null : { kind, value: input }, useHello);
        return null;
    }

    async function submit(event?: FormEvent) {
        event?.preventDefault();
        if (busy) return;

        setBusy(true);
        setError(null);

        const problem = await save().catch(() => "Your unlock method could not be saved. Check the console for details.");
        setBusy(false);
        if (problem) return setError(problem);

        modalProps.onClose();
        onDone?.();
    }

    const label = kind === "pin" ? "PIN" : "Password";
    const inputProps = {
        type: "password",
        inputMode: kind === "pin" ? "numeric" : undefined,
        maxLength: kind === "pin" ? PIN_MAX_LENGTH : undefined,
        autoComplete: "off"
    } as const;

    return (
        <Modal
            {...modalProps}
            size="sm"
            title="Choose how to unlock chats"
            subtitle="This applies to all of your locked chats."
            notice={error ? { message: error, type: "critical", role: "alert" } : undefined}
            actions={[
                { text: "Cancel", variant: "secondary", onClick: modalProps.onClose },
                { text: "Save", variant: "primary", onClick: submit, loading: busy, disabled: busy || (kind === "hello" && !helloAvailable) }
            ]}
        >
            <form className={cl("form")} onSubmit={submit}>
                <div className={cl("methods")} role="group" aria-label="Unlock method">
                    {METHODS.map(method => (
                        <Button
                            key={method.kind}
                            type="button"
                            size="small"
                            variant={method.kind === kind ? "primary" : "secondary"}
                            aria-pressed={method.kind === kind}
                            disabled={busy}
                            onClick={() => selectKind(method.kind)}
                        >
                            {method.label}
                        </Button>
                    ))}
                </div>

                {kind === "hello"
                    ? <Paragraph>
                        {helloProblem ?? "Unlock with your face, fingerprint or Windows PIN. You will be asked to verify once when saving."}
                    </Paragraph>
                    : <>
                        <TextInput {...inputProps} label={label} value={input} onChange={setInput} />
                        <TextInput {...inputProps} label={`Confirm ${label}`} value={confirmation} onChange={setConfirmation} />
                        <FormSwitch
                            title="Also allow Windows Hello"
                            description={helloProblem ?? "Unlock with your face, fingerprint or Windows PIN as well."}
                            value={allowHello && helloAvailable}
                            onChange={setAllowHello}
                            disabled={busy || !helloAvailable}
                            hideBorder
                        />
                        {/* Lets the enter key submit the form, since the visible button is outside of it */}
                        <input type="submit" hidden />
                    </>
                }
            </form>
        </Modal>
    );
}

export function openSetupModal(onDone?: () => void) {
    openModal(props => <SetupModal modalProps={props} onDone={onDone} />);
}

export function changeUnlockMethod() {
    requireAuth("Change unlock method", () => openSetupModal());
}
