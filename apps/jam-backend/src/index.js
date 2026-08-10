import { Rollup } from "@deroll/cmio";
import { LedgerError } from "@riseandshaheen/libcma";
import {
    encodeFunctionData,
    getAddress,
    hexToString,
    parseEther,
    parseUnits,
    slice,
    stringToHex,
} from "viem";
import { Erc20Wallet } from "./Erc20Wallet.js";
import Jam from "./JamManager.js";
import { flushAccountsDrive, openEtherLedger } from "./ledger.js";
import { loadPortalAddresses, matchPortal } from "./portals.js";

import nftContractAbi from "./SimpleERC1155ABI.js";

const portals = loadPortalAddresses();
const ledger = openEtherLedger();
const erc20Wallet = new Erc20Wallet();

/** Set by jam.setNFTAddress input. */
let nftErc1155Address = "";

/**
 * Accepted ERC-20 token for deposits, mints, and withdrawals.
 * Override via PAYMENT_TOKEN_ADDRESS env or jam.setPaymentToken input.
 */
let paymentTokenAddress = process.env.PAYMENT_TOKEN_ADDRESS
    ? getAddress(process.env.PAYMENT_TOKEN_ADDRESS)
    : "";

const paymentTokenDecimals = Number(process.env.PAYMENT_TOKEN_DECIMALS ?? 18);

console.log(
    `[comet] ledger backend=${ledger.backendKind} etherPortal=${portals.ether} erc20Portal=${portals.erc20}`,
);
if (paymentTokenAddress) {
    console.log(
        `[comet] payment token=${paymentTokenAddress} decimals=${paymentTokenDecimals}`,
    );
}

const errorMessage = (error) => {
    if (error instanceof LedgerError) {
        return `${error.message} (code=${error.code})`;
    }
    return error instanceof Error ? error.message : String(error);
};

function reportJson(rollup, value) {
    rollup.emitReport(stringToHex(JSON.stringify(value)));
}

function reportText(rollup, text) {
    rollup.emitReport(stringToHex(text));
}

function parseMintExecPayload(payload, asset) {
    const payloadHex =
        typeof payload === "string"
            ? payload
            : `0x${Buffer.from(payload).toString("hex")}`;

    const execOffsetBytes = asset === "erc20" ? 72 : 52;
    if (payloadHex.length <= execOffsetBytes * 2 + 2) {
        return null;
    }

    try {
        return JSON.parse(hexToString(slice(payloadHex, execOffsetBytes)));
    } catch {
        return null;
    }
}

function mintPriceForJam(jam, asset) {
    return asset === "ether"
        ? parseEther(String(jam.mintPrice))
        : parseUnits(String(jam.mintPrice), paymentTokenDecimals);
}

function balanceForMint(depositor, asset) {
    if (asset === "ether") {
        return ledger.getEtherBalance(depositor);
    }
    return erc20Wallet.getBalance(paymentTokenAddress, depositor);
}

function handleJamMint(rollup, depositor, jamID, asset) {
    console.log(`Processing mint request for jam ${jamID} (${asset}).`);
    const jamToMint = Jam.getJamByID(jamID);
    if (jamToMint === null) {
        reportText(rollup, "Jam not found with given ID");
        return true;
    }

    if (!nftErc1155Address) {
        reportText(rollup, "NFT contract address is not configured");
        return true;
    }

    if (asset === "erc20" && !paymentTokenAddress) {
        reportText(rollup, "Payment token is not configured");
        return true;
    }

    const mintPrice = mintPriceForJam(jamToMint, asset);
    const balance = balanceForMint(depositor, asset);

    if (balance < mintPrice) {
        console.log(`Insufficient ${asset} balance to mint jam ${jamID}.`);
        reportText(
            rollup,
            asset === "ether"
                ? "Insufficient balance to mint. Deposit ether."
                : "Insufficient balance to mint. Deposit ERC-20 tokens.",
        );
        return true;
    }

    console.log(`Jam ${jamID} mint approved.`);
    const callData = encodeFunctionData({
        abi: nftContractAbi,
        functionName: "mint",
        args: [depositor, jamID],
    });

    try {
        rollup.emitVoucher({
            destination: nftErc1155Address,
            value: 0n,
            payload: callData,
        });
    } catch (error) {
        console.error(
            `Mint voucher creation failed for jam ${jamID}: ${errorMessage(error)}`,
        );
        reportText(rollup, `Error creating voucher for minting: ${errorMessage(error)}`);
        return false;
    }

    try {
        Jam.updateCreatorsBalance(
            jamID,
            depositor,
            asset,
            mintPrice,
            ledger,
            erc20Wallet,
            paymentTokenAddress,
        );
        jamToMint.handleMintStats(mintPrice);
    } catch (error) {
        console.error(
            `Mint settlement failed for jam ${jamID}: ${errorMessage(error)}`,
        );
        reportText(rollup, `Error: ${errorMessage(error)}`);
    }

    return true;
}

function handleEtherDeposit(rollup, payload) {
    console.log("Received ether deposit request.");
    try {
        const { sender, value } = ledger.creditEtherDeposit(payload);
        console.log(`Ether deposit processed: ${value} wei from ${sender}`);
        reportJson(rollup, {
            event: "deposit",
            portal: "ether",
            sender,
            value: value.toString(),
        });

        const mintRequest = parseMintExecPayload(payload, "ether");
        if (mintRequest?.action === "jam.mint") {
            return handleJamMint(rollup, sender, mintRequest.jamID, "ether");
        }

        return true;
    } catch (error) {
        console.error(`Ether deposit failed: ${errorMessage(error)}`);
        reportText(rollup, `deposit error: ${errorMessage(error)}`);
        return false;
    }
}

function handleErc20Deposit(rollup, payload) {
    console.log("Received ERC-20 deposit request.");
    try {
        const { token, sender, amount } = erc20Wallet.creditErc20Deposit(payload);
        console.log(
            `ERC-20 deposit processed: ${amount} of ${token} from ${sender}`,
        );
        reportJson(rollup, {
            event: "deposit",
            portal: "erc20",
            token,
            sender,
            amount: amount.toString(),
        });

        if (
            paymentTokenAddress &&
            getAddress(token) !== paymentTokenAddress
        ) {
            reportText(rollup, "Unsupported ERC-20 token");
            return true;
        }

        const mintRequest = parseMintExecPayload(payload, "erc20");
        if (mintRequest?.action === "jam.mint") {
            return handleJamMint(rollup, sender, mintRequest.jamID, "erc20");
        }

        return true;
    } catch (error) {
        console.error(`ERC-20 deposit failed: ${errorMessage(error)}`);
        reportText(rollup, `deposit error: ${errorMessage(error)}`);
        return false;
    }
}

function handleUserAction(rollup, sender, input) {
    const timestamp = input.blockTimestamp ?? Date.now();

    switch (input.action) {
        case "jam.setNFTAddress":
            nftErc1155Address = getAddress(input.address);
            console.log("NFT contract address updated.");
            return true;
        case "jam.setPaymentToken":
            paymentTokenAddress = getAddress(input.address);
            console.log(`Payment token updated to ${paymentTokenAddress}.`);
            return true;
        case "jam.create": {
            new Jam(
                input.name,
                input.description,
                input.mintPrice,
                input.maxEntries,
                input.genesisEntry,
                sender,
                timestamp,
            );
            console.log(`Jam created by ${sender}.`);
            return true;
        }
        case "jam.append": {
            try {
                const jam = Jam.getJamByID(input.jamID);
                if (!jam) {
                    throw new Error(`Jam with ID ${input.jamID} not found.`);
                }
                Jam.appendToJamByID(
                    input.jamID,
                    sender,
                    input.entry,
                    timestamp,
                );
                console.log(`Entry appended to jam ${input.jamID}.`);
                return true;
            } catch (error) {
                console.error(
                    `Appending to jam ${input.jamID} failed: ${errorMessage(error)}`,
                );
                reportText(rollup, `Error: ${errorMessage(error)}`);
                return false;
            }
        }
        case "eth.withdraw": {
            console.log("Received ether withdrawal request.");
            try {
                const amount = BigInt(input.amount);
                ledger.withdrawEther(sender, amount);
                rollup.emitVoucher({
                    destination: sender,
                    value: amount,
                    payload: "0x",
                });
                console.log("Ether withdrawal voucher created.");
                return true;
            } catch (error) {
                console.error(`Ether withdrawal failed: ${errorMessage(error)}`);
                reportText(rollup, `Error withdrawing ether: ${errorMessage(error)}`);
                return false;
            }
        }
        case "erc20.withdraw": {
            console.log("Received ERC-20 withdrawal request.");
            if (!paymentTokenAddress) {
                reportText(rollup, "Payment token is not configured");
                return false;
            }
            try {
                const amount = BigInt(input.amount);
                const voucher = erc20Wallet.withdraw(
                    paymentTokenAddress,
                    sender,
                    amount,
                );
                rollup.emitVoucher(voucher);
                console.log("ERC-20 withdrawal voucher created.");
                return true;
            } catch (error) {
                console.error(
                    `ERC-20 withdrawal failed: ${errorMessage(error)}`,
                );
                reportText(
                    rollup,
                    `Error withdrawing ERC-20: ${errorMessage(error)}`,
                );
                return false;
            }
        }
        default:
            reportText(rollup, "Invalid input action");
            return false;
    }
}

function handleAdvance(request, rollup) {
    try {
        const sender = getAddress(request.msgSender);
        const portal = matchPortal(portals, sender);

        if (portal === "ether") {
            return handleEtherDeposit(rollup, request.payload);
        }
        if (portal === "erc20") {
            return handleErc20Deposit(rollup, request.payload);
        }

        const input = JSON.parse(request.payload.toString("utf8"));
        input.blockTimestamp = Number(request.blockTimestamp);
        return handleUserAction(rollup, sender, input);
    } catch (error) {
        console.error(`Advance handler failed: ${errorMessage(error)}`);
        reportText(rollup, `Error: ${errorMessage(error)}`);
        return false;
    }
}

function handleInspect(request, rollup) {
    try {
        const query = request.payload.toString("utf8");
        const parts = query.split("/");

        switch (parts[0]) {
            case "alljams":
                reportJson(rollup, Jam.getAllJamsLite());
                break;
            case "jams": {
                const jamByID = Jam.getJamByID(Number(parts[1]));
                reportJson(rollup, jamByID);
                break;
            }
            case "openjams":
                reportJson(rollup, Jam.getJamsByStatusLite("open"));
                break;
            case "closedjams":
                reportJson(rollup, Jam.getJamsByStatusLite("closed"));
                break;
            case "user": {
                const userAddress = getAddress(parts[1]);
                reportJson(rollup, {
                    creator: Jam.getJamsByCreator(userAddress),
                    participant: Jam.getJamsByParticipant(userAddress),
                });
                break;
            }
            case "balance": {
                const balanceUserAddress = getAddress(parts[1]);
                reportText(
                    rollup,
                    ledger.getEtherBalance(balanceUserAddress).toString(),
                );
                break;
            }
            case "erc20balance": {
                const token = getAddress(parts[1]);
                const balanceUserAddress = getAddress(parts[2]);
                reportText(
                    rollup,
                    erc20Wallet
                        .getBalance(token, balanceUserAddress)
                        .toString(),
                );
                break;
            }
            case "paymenttoken":
                reportJson(rollup, {
                    paymentToken: paymentTokenAddress || null,
                    decimals: paymentTokenDecimals,
                });
                break;
            case "jamstats":
                reportJson(rollup, Jam.getAllJamsStats());
                break;
            case "nftaddress":
                reportJson(rollup, {
                    nftAddress: nftErc1155Address || null,
                });
                break;
            case "nextjamid":
                reportJson(rollup, { nextJamId: Jam.getNextJamId() });
                break;
            case "health":
                reportJson(rollup, {
                    ok: true,
                    backend: ledger.backendKind,
                    io: "cmio",
                    portals,
                    paymentToken: paymentTokenAddress || null,
                });
                break;
            default:
                throw new Error("Invalid inspect action");
        }
    } catch (error) {
        console.error(`Inspect handler failed: ${errorMessage(error)}`);
        reportText(rollup, `Error: ${errorMessage(error)}`);
    }
}

async function main() {
    const rollup = new Rollup();
    console.log("[comet] cmio rollup device open");

    await rollup.run({
        advance(request, r) {
            const ok = handleAdvance(request, r);
            flushAccountsDrive();
            return ok;
        },
        inspect(request, r) {
            handleInspect(request, r);
            flushAccountsDrive();
        },
    });
}

main().catch((error) => {
    console.error(`Application startup failed: ${errorMessage(error)}`);
    process.exit(1);
});
