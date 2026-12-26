/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

import { execFile } from "child_process";
import { BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { join } from "path";

// Every export of this file is callable from the renderer, so none of them accept arguments:
// nothing the renderer sends can end up in the PowerShell script.

const PROMPT_TIMEOUT = 2 * 60_000;

// Windows Hello is only exposed as a WinRT API. PowerShell 5.1 ships with Windows and can call it,
// which avoids having to distribute a native node module.
const PRELUDE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$verifier = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
} | Select-Object -First 1
function Wait-Operation($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    $task.Wait()
    [Console]::Out.Write($task.Result.ToString())
}
`;

const CHECK_SCRIPT = `${PRELUDE}
$type = [Windows.Security.Credentials.UI.UserConsentVerifierAvailability, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
Wait-Operation ($verifier::CheckAvailabilityAsync()) $type
`;

// The plain RequestVerificationAsync has no idea which window it belongs to, so its prompt tends to open behind Discord.
// The interop interface lets us attach it to the Discord window instead.
const makeVerifyScript = (windowHandle: string) => `${PRELUDE}
$type = [Windows.Security.Credentials.UI.UserConsentVerificationResult, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
$message = 'Unlock your Discord chats'
try {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;

[ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
public interface IUserConsentVerifierInterop {
    [return: MarshalAs(UnmanagedType.IInspectable)]
    object RequestVerificationForWindowAsync(IntPtr window, [MarshalAs(UnmanagedType.HString)] string message, [In] ref Guid iid);
}

public static class LockChatsHello {
    public static object Request(Type verifier, long window, string message) {
        // IAsyncOperation<UserConsentVerificationResult>
        Guid iid = new Guid("fd596ffd-2318-558f-9dbe-d21df43764a5");
        var interop = (IUserConsentVerifierInterop)WindowsRuntimeMarshal.GetActivationFactory(verifier);
        return interop.RequestVerificationForWindowAsync(new IntPtr(window), message, ref iid);
    }
}
'@
    $operation = [LockChatsHello]::Request($verifier, ${windowHandle}, $message)
} catch {
    $operation = $verifier::RequestVerificationAsync($message)
}
Wait-Operation $operation $type
`;

function runPowerShell(script: string) {
    const exe = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const encoded = Buffer.from(script, "utf16le").toString("base64");

    return new Promise<string>((resolve, reject) => {
        execFile(
            exe,
            ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
            { windowsHide: true, timeout: PROMPT_TIMEOUT },
            (error, stdout) => error ? reject(error) : resolve(stdout.trim())
        );
    });
}

function getWindowHandle(event: IpcMainInvokeEvent) {
    const handle = BrowserWindow.fromWebContents(event.sender)?.getNativeWindowHandle();
    if (!handle) return "0";
    return (handle.length === 8 ? handle.readBigInt64LE() : handle.readInt32LE()).toString();
}

/** Resolves to a UserConsentVerifierAvailability name, "Unsupported" or "Error" */
export async function checkHello(_: IpcMainInvokeEvent) {
    if (process.platform !== "win32") return "Unsupported";

    try {
        return await runPowerShell(CHECK_SCRIPT);
    } catch (e) {
        console.error("[LockChats] Failed to check Windows Hello availability", e);
        return "Error";
    }
}

let pendingVerification: Promise<string> | null = null;

/** Resolves to a UserConsentVerificationResult name, "Unsupported" or "Error" */
export async function verifyHello(event: IpcMainInvokeEvent) {
    if (process.platform !== "win32") return "Unsupported";

    // Never stack prompts on top of each other
    pendingVerification ??= runPowerShell(makeVerifyScript(getWindowHandle(event)))
        .catch(e => {
            console.error("[LockChats] Windows Hello verification failed", e);
            return "Error";
        })
        .finally(() => pendingVerification = null);

    return pendingVerification;
}
