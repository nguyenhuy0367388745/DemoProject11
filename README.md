# CollateralVault — Peer-to-Peer Lending with ETH Collateral

A full-stack decentralized Peer-to-Peer (P2P) lending application built with **Solidity 0.8.24**, **Hardhat**, **Ganache**, **React**, and **ethers.js v6**.

Borrowers lock **ETH** as collateral to request **MockUSD (`mUSD`)** stablecoin loans subject to an on-chain **Loan-to-Value (LTV)** rule. Lenders fund loan requests, earn fixed-term interest when repaid before the deadline, and can claim the locked ETH collateral if the borrower defaults after the deadline.

---

## Project Structure

```text
D:\Demosp
├── contracts/
│   ├── CollateralP2PLending.sol   # Core P2P lending contract (LTV, escrow, interest, liquidation)
│   └── MockUSD.sol                # ERC-20 stablecoin with owner mint + demo faucet
├── scripts/
│   └── deploy.js                  # Deploys contracts & writes frontend/src/contracts/deployment.json
├── test/
│   └── CollateralP2PLending.test.js # 18 automated unit, revert/failure, and gas measurement tests
├── frontend/
│   ├── src/
│   │   ├── App.jsx                # React UI with MetaMask + ethers.js v6 integration
│   │   ├── index.css              # Dashboard styling
│   │   └── contracts/
│   │       └── deployment.json    # Auto-generated contract addresses & ABIs
│   └── package.json
├── docs/
│   ├── PROJECT_REPORT.md          # 4–6 page technical report (Design, Diagrams, Security, Gas)
│   ├── PROJECT_REPORT.html        # Print-ready A4 HTML report (exportable to PDF via browser)
│   └── DEMO_SCRIPT.md             # 10-minute live demo script on Ganache + MetaMask
├── test-results.txt               # Saved test output & hardhat-gas-reporter table
├── hardhat.config.js
└── package.json
```

---

## Core Features & Rules

1. **ETH Collateral Escrow & Loan-to-Value (LTV) Rule**
   - Default `ethPriceUsd = 2000 * 1e18` ($2,000 per ETH) and `maxLtvBps = 7000` (70%).
   - Maximum borrowable `mUSD`:
     $$\text{maxBorrowable} = \frac{\text{collateralWei} \times \text{ethPriceUsd} \times \text{maxLtvBps}}{10^{18} \times 10000}$$
   - Requests exceeding `maxLtvBps` revert with `LTVExceeded`.
2. **P2P Funding & Fixed-Term Interest**
   - Lenders browse open requests (`Requested`) and fund them with `mUSD` (`fundLoan`).
   - `fundedAt` and `deadline = fundedAt + duration` start at funding time.
   - Upon timely repayment (`repayLoan`), borrower pays `principal + (principal * interestBps / 10000)` to the lender and automatically reclaims the locked ETH.
3. **Default Liquidation**
   - If `block.timestamp > deadline`, `repayLoan` reverts (`DeadlineExpired`), and the lender can call `claimCollateral` to seize the locked ETH.
4. **Access Control & Events**
   - `Ownable` admin functions (`setEthPriceUsd`, `setMaxLtvBps`, `pause`, `unpause`) protected by `onlyOwner`.
   - Events emitted on every state transition: `LoanRequested`, `LoanCancelled`, `LoanFunded`, `LoanRepaid`, `CollateralClaimed`, `EthPriceUpdated`, `MaxLtvUpdated`, `Paused`, `Unpaused`.
5. **Gas Optimizations**
   - 3-slot storage packing of `struct Loan` (9 fields in 96 bytes instead of 8–9 slots).
   - `immutable lendingToken`, custom errors, and `unchecked` increments.

---

## Prerequisites

- **Node.js** v18+ (tested on `v24.16.0`) and **npm**
- **MetaMask** browser extension

---

## Setup & Installation

### 1. Install dependencies
```powershell
cd D:\Demosp
npm install

cd D:\Demosp\frontend
npm install
```

### 2. Compile & Run Automated Tests
```powershell
cd D:\Demosp
npm run compile
npm test
```

To run tests with the full `hardhat-gas-reporter` breakdown:
```powershell
npm run test:gas
```
Observed results are saved in `test-results.txt` (**18 passing**).

### 3. Start Local Ganache Blockchain
Open Terminal 1:
```powershell
cd D:\Demosp
npm run ganache
```
This starts Ganache on `http://127.0.0.1:8545` with Chain ID `1337` and deterministic accounts (`--wallet.seed p2p-lending-demo-seed`).
*(Alternatively, if using Ganache GUI on port `7545`, use `--network ganacheGui` in the deploy step below.)*

### 4. Deploy Smart Contracts to Ganache
Open Terminal 2:
```powershell
cd D:\Demosp
npm run deploy:ganache
```
This script:
- Deploys `MockUSD` and `CollateralP2PLending`
- Mints `5,000 mUSD` to the first 4 Ganache accounts
- Automatically updates `frontend/src/contracts/deployment.json` with the deployed addresses and ABIs

### 5. Launch the Web Frontend
In Terminal 2:
```powershell
cd D:\Demosp\frontend
npm run dev
```
Open `http://localhost:5173` in your browser.

---

## MetaMask Configuration for Ganache

1. Open MetaMask → **Add Network** (or click **"Switch to Ganache"** in the web UI):
   - **Network Name:** `Ganache Local`
   - **RPC URL:** `http://127.0.0.1:8545`
   - **Chain ID:** `1337`
   - **Currency Symbol:** `ETH`
2. Import at least two Ganache accounts using their private keys printed by `npm run ganache`:
   - **Account #0 (`0x98bd...8860`)**: Deployer / Owner / Admin
   - **Account #1 (`0x2bb1...c300`)**: Borrower
   - **Account #2 (`0x5ca2...7E7C`)**: Lender
3. **Note on resetting Ganache:** If you restart Ganache, reset MetaMask account nonce (`MetaMask → Settings → Advanced → Clear activity tab data`) so MetaMask doesn't use stale nonces.

---

## Deliverables Summary

- **Source Code & Tests:** `contracts/`, `scripts/`, `test/`, `frontend/`
- **Saved Test & Gas Output:** [`test-results.txt`](test-results.txt)
- **4–6 Page Technical Report:** [`docs/PROJECT_REPORT.md`](docs/PROJECT_REPORT.md) and print-ready [`docs/PROJECT_REPORT.html`](docs/PROJECT_REPORT.html)
- **10-Minute Live Demo Guide:** [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md)
