# 10-Minute Live Demo Script (Ganache + MetaMask)

## Pre-Demo Checklist (Before Presenting)
1. Terminal 1 running: `cd D:\Demosp && npm run ganache`
2. Terminal 2 deployed: `cd D:\Demosp && npm run deploy:ganache`
3. Terminal 2 running UI: `cd D:\Demosp\frontend && npm run dev`
4. Browser open to `http://localhost:5173` with MetaMask unlocked and 3 Ganache accounts imported:
   - **Account #0 (`0x98bd2A6ED79C3dB74365b7F54aca734E92618860`)** — Owner / Oracle Admin
   - **Account #1 (`0x2bb1A31Fc30C86992272d444a98cA727694Bc300`)** — Borrower
   - **Account #2 (`0x5ca26CF89C04124edBE33c521F55C1B069407E7C`)** — Lender

---

## Minute-by-Minute Walkthrough

### Minute 0:00 – 1:30 | Architecture & Wallet Connection
- Explain the protocol goal: trustless P2P loans where borrowers lock **ETH** to borrow **`mUSD`** stablecoin without selling their ETH.
- Click **Connect MetaMask** (connected to Ganache Chain ID `1337`).
- Point out top metrics: **ETH Price = $2,000**, **Max LTV = 70%**, **Protocol = ACTIVE**, and initial `5,000 mUSD` balance seeded by deployment script.

### Minute 1:30 – 3:00 | Loan-to-Value (LTV) Rule Enforcement (Failure Case Demo)
- Switch MetaMask to **Account #1 (Borrower)** and open **Request Loan (Borrow)**.
- Enter `1` ETH collateral (`$2,000` value; max 70% LTV = `1,400 mUSD`).
- Try entering **`1600` mUSD** principal → point out the live red LTV bar (`80% > 70%`).
- Submit transaction anyway and confirm in MetaMask → demonstrate the on-chain smart contract revert **`LTVExceeded(1600e18, 1400e18)`** caught cleanly in the UI banner.

### Minute 3:00 – 4:30 | Creating a Valid Loan Request
- Change principal to **`1000` mUSD** (50% LTV), interest **`5%`**, duration **`60s (Quick Demo)`** or **`5m`**.
- Submit and confirm in MetaMask.
- Show the new **Loan #0 (`Requested`)** in **Loan Marketplace** and note that the Borrower's ETH balance decreased by `1 ETH` (now locked in contract escrow) and `LoanRequested` appeared in the **On-Chain Event Log**.

### Minute 4:30 – 6:00 | Funding the Loan (Lender)
- Switch MetaMask to **Account #2 (Lender)**.
- Click **Approve & Fund (1000 mUSD)** on **Loan #0**.
- Confirm Step 1 (`MockUSD.approve`) and Step 2 (`fundLoan`).
- Point out:
  - Loan status changed to **`Funded`** with a live deadline countdown.
  - Lender's `mUSD` balance dropped by `1,000 mUSD`.
  - Switch briefly to Borrower (or show balance): Borrower now has `+1,000 mUSD` (`6,000 mUSD`).

### Minute 6:00 – 7:30 | On-Time Repayment with Interest (Happy Path)
- With **Account #1 (Borrower)** active on **Loan #0**, click **Approve & Repay (1050 mUSD)** before the countdown hits zero.
- Confirm `approve` and `repayLoan` in MetaMask.
- Point out:
  - Loan status becomes **`Repaid`**.
  - Borrower received the **`1 ETH`** collateral back.
  - Lender received `1,000 mUSD` principal + `50 mUSD` (5%) interest.
  - `LoanRepaid` event logged at the bottom.

### Minute 7:30 – 9:00 | Missed Deadline & Collateral Liquidation
- Switch to **Account #1 (Borrower)**, create **Loan #1** with `0.5 ETH` collateral (`$1,000` value), `500 mUSD` principal, `10%` interest, and **`60s (Quick Demo)`** duration.
- Switch to **Account #2 (Lender)** and **Approve & Fund** Loan #1.
- Wait ~60 seconds (while waiting, show the **Admin & Oracle** tab using **Account #0 (Owner)** — demonstrate updating ETH price or pausing/unpausing, and point out non-owners cannot edit those controls).
- Once Loan #1 countdown displays **`Overdue by ...`**, click **Claim 0.5 ETH Collateral** as the Lender.
- Show status **`Defaulted`**, Lender's ETH balance increased by `+0.5 ETH`, and `CollateralClaimed` event emitted.

### Minute 9:00 – 10:00 | Automated Tests & Gas Analysis Recap
- In terminal, run `npm test` to show all **18 passing tests** (happy paths + 9 failure/revert cases) and highlight the **3-slot struct packing** gas optimization (~`106k–124k` gas for `createLoanRequest`, `~60.7k` for `fundLoan`, `~62.7k` for `repayLoan`).
