import { getAddress, padHex, slice, toHex } from "viem";

/**
 * In-memory L2 ether ledger for Rollups v2 portal deposits and withdrawals.
 */
export class EtherWallet {
    /** @type {Map<string, bigint>} */
    #balances = new Map();

    #normalizeAddress(address) {
        return getAddress(address);
    }

    getBalance(address) {
        return this.#balances.get(this.#normalizeAddress(address)) ?? 0n;
    }

    /** @deprecated Use getBalance — kept for call-site clarity during migration. */
    etherBalanceOf(address) {
        return this.getBalance(address);
    }

    credit(address, amount) {
        const key = this.#normalizeAddress(address);
        this.#balances.set(key, this.getBalance(key) + amount);
    }

    /**
     * Credit an EtherPortal deposit from packed advance payload.
     * @param {`0x${string}`} payload
     */
    creditEtherDeposit(payload) {
        const sender = getAddress(slice(payload, 0, 20));
        const value = BigInt(slice(payload, 20, 52));
        this.credit(sender, value);
        return { sender, value };
    }

    transfer(from, to, amount) {
        const fromKey = this.#normalizeAddress(from);
        const toKey = this.#normalizeAddress(to);
        const balance = this.getBalance(fromKey);
        if (balance < amount) {
            throw new Error(`insufficient balance of user ${fromKey}`);
        }
        this.#balances.set(fromKey, balance - amount);
        this.#balances.set(toKey, this.getBalance(toKey) + amount);
    }

    /**
     * Debit balance and return voucher fields for POST /voucher.
     * @returns {{ destination: `0x${string}`, value: bigint, payload: `0x` }}
     */
    withdraw(address, amount) {
        const key = this.#normalizeAddress(address);
        const balance = this.getBalance(key);
        if (balance < amount) {
            throw new Error(
                `insufficient balance of user ${key}: ${amount.toString()} > ${balance.toString()}`,
            );
        }
        this.#balances.set(key, balance - amount);
        return {
            destination: key,
            value: amount,
            payload: "0x",
        };
    }

    /** @deprecated Use withdraw — matches prior Deroll naming. */
    withdrawEther(address, amount) {
        return this.withdraw(address, amount);
    }

    /** @deprecated Use transfer — matches prior Deroll naming. */
    transferEther(from, to, amount) {
        this.transfer(from, to, amount);
    }
}

export function voucherWithPaddedValue(voucher) {
    return {
        destination: voucher.destination,
        value: padHex(toHex(voucher.value), { size: 32 }),
        payload: voucher.payload,
    };
}
