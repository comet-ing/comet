import { etherPortalAddress } from "@cartesi/viem/abi";
import {
    encodeFunctionData,
    getAddress,
    hexToString,
    parseEther,
    slice,
    stringToHex,
} from "viem";
import { EtherWallet, voucherWithPaddedValue } from "./EtherWallet.js";
import Jam from "./JamManager.js";
import { createRollupOutputs, runFinishLoop } from "./rollupServer.js";

import nftContractAbi from "./SimpleERC1155ABI.js";

const outputs = createRollupOutputs();

const etherPortal = getAddress(
    process.env.ETHER_PORTAL_ADDRESS ?? etherPortalAddress,
);

/** Set by jam.setNFTAddress input. */
let nftErc1155Address = "";

const wallet = new EtherWallet();

const errorMessage = (error) =>
    error instanceof Error ? error.message : String(error);

async function handleEtherDeposit({ payload }) {
    console.log("Received ether deposit request.");
    try {
        wallet.creditEtherDeposit(payload);
        console.log("Ether deposit processed successfully.");
    } catch (error) {
        console.error(`Ether deposit failed: ${errorMessage(error)}`);
        return "reject";
    }

    const depositor = getAddress(slice(payload, 0, 20));

    if (payload.length <= 53 * 2) {
        return "accept";
    }

    let etherDepositExecJSON;
    try {
        etherDepositExecJSON = JSON.parse(hexToString(slice(payload, 52)));
    } catch (error) {
        console.warn(
            "Invalid ether deposit execution payload; treating as simple deposit.",
        );
        return "accept";
    }

    if (etherDepositExecJSON.action !== "jam.mint" || !nftErc1155Address) {
        console.warn(
            "Ether deposit did not include a valid mint request; treating as simple deposit.",
        );
        return "accept";
    }

    console.log(
        `Processing mint request for jam ${etherDepositExecJSON.jamID}.`,
    );
    const jamToMint = Jam.getJamByID(etherDepositExecJSON.jamID);
    if (jamToMint === null) {
        await outputs.createReport({
            payload: stringToHex("Jam not found with given ID"),
        });
        return "accept";
    }

    const minterEthBalance = wallet.getBalance(depositor);
    const jamMintPrice = parseEther(String(jamToMint.mintPrice));

    if (minterEthBalance < jamMintPrice) {
        console.log(
            `Insufficient balance to mint jam ${etherDepositExecJSON.jamID}.`,
        );
        await outputs.createReport({
            payload: stringToHex(
                "Insufficient balance to mint. Deposit ether.",
            ),
        });
        return "accept";
    }

    console.log(`Jam ${etherDepositExecJSON.jamID} mint approved.`);
    const callData = encodeFunctionData({
        abi: nftContractAbi,
        functionName: "mint",
        args: [depositor, etherDepositExecJSON.jamID],
    });
    console.log(
        `Creating mint voucher for jam ${etherDepositExecJSON.jamID}.`,
    );

    try {
        await outputs.createVoucher({
            destination: nftErc1155Address,
            value: "0x0000000000000000000000000000000000000000000000000000000000000000",
            payload: callData,
        });
    } catch (error) {
        console.error(
            `Mint voucher creation failed for jam ${etherDepositExecJSON.jamID}: ${errorMessage(error)}`,
        );
        await outputs.createReport({
            payload: stringToHex(
                `Error creating voucher for minting: ${error.message}`,
            ),
        });
        return "reject";
    }

    try {
        Jam.updateCreatorsBalance(
            etherDepositExecJSON.jamID,
            depositor,
            wallet,
        );
        jamToMint.handleMintStats(jamMintPrice);
    } catch (error) {
        console.error(
            `Mint settlement failed for jam ${etherDepositExecJSON.jamID}: ${errorMessage(error)}`,
        );
        await outputs.createReport({
            payload: stringToHex(`Error: ${error.message}`),
        });
    }

    return "accept";
}

async function handleAdvance({ metadata, payload }) {
    try {
        const sender = getAddress(metadata.msg_sender);

        if (sender === etherPortal) {
            return handleEtherDeposit({ payload });
        }

        const input = JSON.parse(hexToString(payload));
        const timestamp = metadata.block_timestamp ?? Date.now();

        try {
            switch (input.action) {
                case "jam.setNFTAddress":
                    nftErc1155Address = getAddress(input.address);
                    console.log("NFT contract address updated.");
                    break;
                case "jam.create": {
                    const newJam = new Jam(
                        input.name,
                        input.description,
                        input.mintPrice,
                        input.maxEntries,
                        input.genesisEntry,
                        sender,
                        timestamp,
                    );
                    console.log(`Jam with ID ${newJam.id} was created.`);
                    break;
                }
                case "jam.append":
                    try {
                        const jam = Jam.getJamByID(input.jamID);
                        if (!jam) {
                            throw new Error(
                                `Jam with ID ${input.jamID} not found.`,
                            );
                        }

                        Jam.appendToJamByID(
                            input.jamID,
                            sender,
                            input.entry,
                            timestamp,
                        );
                        console.log(`Entry appended to jam ${input.jamID}.`);
                    } catch (error) {
                        console.error(
                            `Appending to jam ${input.jamID} failed: ${errorMessage(error)}`,
                        );
                        await outputs.createReport({
                            payload: stringToHex(`Error: ${error.message}`),
                        });
                        return "reject";
                    }
                    break;
                case "eth.withdraw": {
                    console.log("Received ether withdrawal request.");
                    const amountToWithdraw = BigInt(input.amount);
                    try {
                        const voucher = wallet.withdraw(
                            sender,
                            amountToWithdraw,
                        );
                        await outputs.createVoucher(
                            voucherWithPaddedValue(voucher),
                        );
                        console.log("Ether withdrawal voucher created.");
                    } catch (error) {
                        console.error(
                            `Ether withdrawal failed: ${errorMessage(error)}`,
                        );
                        await outputs.createReport({
                            payload: stringToHex(
                                `Error withdrawing ether: ${error.message}`,
                            ),
                        });
                        return "reject";
                    }
                    break;
                }
                default:
                    throw new Error("Invalid input action");
            }
        } catch (error) {
            console.error(
                `Advance action processing failed: ${errorMessage(error)}`,
            );
            await outputs.createReport({
                payload: stringToHex(
                    `Error processing jam action: ${error.message}`,
                ),
            });
            return "reject";
        }

        return "accept";
    } catch (error) {
        console.error(`Advance handler failed: ${errorMessage(error)}`);
        await outputs.createReport({
            payload: stringToHex(`Error: ${error.message}`),
        });
        return "reject";
    }
}

async function handleInspect({ payload }) {
    try {
        const decodedPayload = hexToString(payload);
        const payloadArr = decodedPayload.split("/");

        switch (payloadArr[0]) {
            case "alljams": {
                const lightJams = Jam.getAllJamsLite();
                try {
                    await outputs.createReport({
                        payload: stringToHex(JSON.stringify(lightJams)),
                    });
                } catch (error) {
                    console.error(
                        `Failed to serialize all jams response: ${errorMessage(error)}`,
                    );
                    await outputs.createReport({
                        payload: stringToHex(`Error: ${error.message}`),
                    });
                }
                break;
            }
            case "jams": {
                const jamID = payloadArr[1];
                const jamByID = Jam.getJamByID(Number(jamID));
                await outputs.createReport({
                    payload: stringToHex(JSON.stringify(jamByID)),
                });
                break;
            }
            case "openjams": {
                const openJams = Jam.getJamsByStatusLite("open");
                await outputs.createReport({
                    payload: stringToHex(JSON.stringify(openJams)),
                });
                break;
            }
            case "closedjams": {
                const closedJams = Jam.getJamsByStatusLite("closed");
                await outputs.createReport({
                    payload: stringToHex(JSON.stringify(closedJams)),
                });
                break;
            }
            case "user": {
                const userAddress = getAddress(payloadArr[1]);
                const creatorJams = Jam.getJamsByCreator(userAddress);
                const participantJams =
                    Jam.getJamsByParticipant(userAddress);
                await outputs.createReport({
                    payload: stringToHex(
                        JSON.stringify({
                            creator: creatorJams,
                            participant: participantJams,
                        }),
                    ),
                });
                break;
            }
            case "balance": {
                const balanceUserAddress = getAddress(payloadArr[1]);
                const ethBalance = wallet.getBalance(balanceUserAddress);
                console.log("Returning ether balance.");
                await outputs.createReport({
                    payload: stringToHex(String(ethBalance)),
                });
                break;
            }
            case "jamstats": {
                const allJamStats = Jam.getAllJamsStats();
                await outputs.createReport({
                    payload: stringToHex(JSON.stringify(allJamStats)),
                });
                break;
            }
            case "nftaddress": {
                const nftAddress = nftErc1155Address || null;
                await outputs.createReport({
                    payload: stringToHex(JSON.stringify({ nftAddress })),
                });
                break;
            }
            case "nextjamid": {
                const nextJamId = Jam.getNextJamId();
                await outputs.createReport({
                    payload: stringToHex(JSON.stringify({ nextJamId })),
                });
                break;
            }
            default:
                throw new Error("Invalid inspect action");
        }
    } catch (error) {
        console.error(`Inspect handler failed: ${errorMessage(error)}`);
        await outputs.createReport({
            payload: stringToHex(`Error: ${error.message}`),
        });
    }
}

runFinishLoop({ handleAdvance, handleInspect }).catch((error) => {
    console.error(`Application startup failed: ${errorMessage(error)}`);
    process.exit(1);
});
