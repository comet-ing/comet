import {
    erc20PortalAddress,
    etherPortalAddress,
} from "@cartesi/viem/abi";
import { getAddress } from "viem";

export function loadPortalAddresses() {
    return {
        ether: getAddress(
            process.env.ETHER_PORTAL_ADDRESS ?? etherPortalAddress,
        ),
        erc20: getAddress(
            process.env.ERC20_PORTAL_ADDRESS ?? erc20PortalAddress,
        ),
    };
}

export function matchPortal(portals, sender) {
    const normalized = getAddress(sender);
    if (normalized === portals.ether) {
        return "ether";
    }
    if (normalized === portals.erc20) {
        return "erc20";
    }
    return undefined;
}
