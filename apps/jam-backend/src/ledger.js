import { execFileSync } from "node:child_process";
import {
    ACCOUNTS_DRIVE_PATH,
    ACCOUNTS_DRIVE_SIZE_4MIB,
    Ledger,
} from "@riseandshaheen/libcma";

const maxAccounts = Number(process.env.LIBCMA_MAX_ACCOUNTS ?? 4096);
const memoryLength = Number(
    process.env.LIBCMA_MEMORY_LENGTH ?? ACCOUNTS_DRIVE_SIZE_4MIB,
);
const accountsPath = process.env.LIBCMA_ACCOUNTS_PATH ?? ACCOUNTS_DRIVE_PATH;

/**
 * Open the libcma Ether ledger on the accounts drive (machine) or in-memory (host).
 */
export function openEtherLedger() {
    if (process.env.LIBCMA_BACKEND === "memory") {
        return Ledger.openEtherBuffer(
            { maxAccounts, memoryLength },
            { backend: "memory" },
        );
    }

    const prefer =
        process.env.LIBCMA_BACKEND === "native" ? "native" : "auto";

    try {
        return Ledger.openEtherFile(
            accountsPath,
            { maxAccounts, memoryLength, offset: 0 },
            { backend: prefer },
        );
    } catch (error) {
        // Never fall back to an in-memory ledger when native is required —
        // emergency-withdrawal proofs would otherwise be empty / wrong.
        if (prefer === "native") {
            throw error;
        }
        console.warn(
            `[ledger] openEtherFile(${accountsPath}) failed (${String(error)}); using buffer backend`,
        );
        return Ledger.openEtherBuffer(
            { maxAccounts, memoryLength },
            { backend: "auto" },
        );
    }
}

/**
 * Flush libcma mmap dirty pages before yielding (emergency-withdrawal snapshots).
 */
export function flushAccountsDrive() {
    try {
        execFileSync("sync", { stdio: "ignore" });
    } catch {
        // Host / slim images may lack `sync`; machine image has busybox sync.
    }
}
