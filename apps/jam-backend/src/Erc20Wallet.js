import { encodeFunctionData, erc20Abi, getAddress, slice } from "viem";

/**
 * In-memory L2 ERC-20 ledger. libcma Phase 1 is Ether-only; ERC-20 balances
 * live in app state and withdrawals emit transfer vouchers on L1.
 */
export class Erc20Wallet {
    /** @type {Map<string, Map<string, bigint>>} token -> (user -> balance) */
    #balancesByToken = new Map();

    #tokenKey(token) {
        return getAddress(token);
    }

    #userKey(address) {
        return getAddress(address);
    }

    #tokenBalances(token) {
        const key = this.#tokenKey(token);
        let balances = this.#balancesByToken.get(key);
        if (!balances) {
            balances = new Map();
            this.#balancesByToken.set(key, balances);
        }
        return balances;
    }

    getBalance(token, address) {
        return this.#tokenBalances(token).get(this.#userKey(address)) ?? 0n;
    }

    credit(token, address, amount) {
        const key = this.#userKey(address);
        const balances = this.#tokenBalances(token);
        balances.set(key, this.getBalance(token, key) + amount);
    }

    /**
     * Credit from a packed ERC20Portal advance payload:
     * token (20) || sender (20) || amount (32) || execLayerData?
     */
    creditErc20Deposit(payload) {
        const payloadHex = typeof payload === "string" ? payload : `0x${Buffer.from(payload).toString("hex")}`;
        if (payloadHex.length < 72 * 2 + 2) {
            throw new Error("invalid ERC-20 deposit payload");
        }

        const token = getAddress(slice(payloadHex, 0, 20));
        const sender = getAddress(slice(payloadHex, 20, 40));
        const amount = BigInt(slice(payloadHex, 40, 72));
        this.credit(token, sender, amount);
        return { token, sender, amount };
    }

    transfer(token, from, to, amount) {
        const fromKey = this.#userKey(from);
        const toKey = this.#userKey(to);
        const balances = this.#tokenBalances(token);
        const balance = this.getBalance(token, fromKey);
        if (balance < amount) {
            throw new Error(`insufficient ERC-20 balance of user ${fromKey}`);
        }
        balances.set(fromKey, balance - amount);
        balances.set(toKey, this.getBalance(token, toKey) + amount);
    }

    /**
     * Debit balance and return voucher fields for emitVoucher.
     */
    withdraw(token, address, amount) {
        const tokenKey = this.#tokenKey(token);
        const userKey = this.#userKey(address);
        const balance = this.getBalance(tokenKey, userKey);
        if (balance < amount) {
            throw new Error(
                `insufficient ERC-20 balance of user ${userKey}: ${amount.toString()} > ${balance.toString()}`,
            );
        }
        this.#tokenBalances(tokenKey).set(userKey, balance - amount);
        return {
            destination: tokenKey,
            value: 0n,
            payload: encodeFunctionData({
                abi: erc20Abi,
                functionName: "transfer",
                args: [userKey, amount],
            }),
        };
    }
}
