/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import type { RenderModalProps } from "@vencord/discord-types";
import { Modal, openModal } from "@webpack/common";

import { getUnlockMethod } from "../store";
import { UnlockForm } from "./UnlockForm";

interface AuthModalProps {
    modalProps: RenderModalProps;
    title: string;
    onSuccess(): void;
}

function AuthModal({ modalProps, title, onSuccess }: AuthModalProps) {
    return (
        <Modal {...modalProps} size="sm" title={title} subtitle="Verify that it's you to continue.">
            <UnlockForm
                submitText="Continue"
                onSuccess={() => {
                    modalProps.onClose();
                    onSuccess();
                }}
            />
        </Modal>
    );
}

/** Runs the callback once the user has verified themselves, or right away if there is nothing to verify against yet */
export function requireAuth(title: string, onSuccess: () => void) {
    if (!getUnlockMethod()) return onSuccess();
    openModal(props => <AuthModal modalProps={props} title={title} onSuccess={onSuccess} />);
}
