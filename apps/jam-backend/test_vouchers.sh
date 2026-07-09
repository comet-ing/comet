#!/bin/bash
set -euo pipefail

APP="${APP_ADDRESS:-0x06bdc4771664bc0cb4acaea081c0bf0048d2e9a5}"
INPUT_BOX="0x346B3df038FE9f8380071eC6514D5a83aD143939"
ETHER_PORTAL="0x8b53327575ac999bdfa8003f4b5134DFF9027516"
RPC="${RPC_URL:-http://127.0.0.1:6751/anvil}"
MNEMONIC="test test test test test test test test test test test junk"

json_hex() {
  node -e "const {stringToHex}=require('viem'); console.log(stringToHex($1).slice(2))"
}

send_withdraw() {
  local idx=$1 amount=$2
  local hex
  hex=$(json_hex "JSON.stringify({action:'eth.withdraw',amount:'$amount'})")
  echo ">> Account $idx: withdraw $amount wei"
  cast send --mnemonic "$MNEMONIC" --mnemonic-index "$idx" --rpc-url "$RPC" \
    "$INPUT_BOX" "addInput(address,bytes)(bytes32)" "$APP" "$hex" >/dev/null
}

send_mint_deposit() {
  local idx=$1 jam_id=$2 eth_amount=$3
  local hex
  hex=$(json_hex "JSON.stringify({action:'jam.mint',jamID:$jam_id})")
  echo ">> Account $idx: deposit ${eth_amount}ether + mint jam $jam_id"
  cast send --mnemonic "$MNEMONIC" --mnemonic-index "$idx" --rpc-url "$RPC" \
    "$ETHER_PORTAL" "depositEther(address,bytes)" "$APP" "$hex" \
    --value "${eth_amount}ether" >/dev/null
}

echo "=== Emitting voucher test inputs ==="
# Withdrawals from participant addresses (mint proceeds recipients)
send_withdraw 1 "500000000000000000"    # 0.5 ETH from account 1
send_withdraw 2 "300000000000000000"    # 0.3 ETH from account 2
send_withdraw 4 "200000000000000000"    # 0.2 ETH from account 4
send_withdraw 0 "500000000000000000"    # 0.5 ETH from creator account 0

# ERC1155 mints from fresh accounts (need portal deposit first)
send_mint_deposit 5 0 4                # account 5 mints jam 0
send_mint_deposit 3 0 4                 # account 3 mints jam 0

echo "=== Done emitting inputs ==="
