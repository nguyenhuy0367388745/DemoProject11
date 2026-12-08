# CollateralVault: Peer-to-Peer Lending with ETH Collateral
**Technical Project Report (Design, Contract Diagram, Security & Gas Analysis)**

---

## 1. Executive Summary & Problem Statement

Peer-to-Peer (P2P) collateralized lending enables borrowers to obtain stablecoin liquidity (`MockUSD`, symbol `mUSD`) without selling their volatile Ether (`ETH`) holdings, while allowing lenders to earn fixed-term interest backed by verifiable on-chain collateral. Unlike pooled money markets (e.g., Aave or Compound), P2P lending matches individual borrowers and lenders directly under explicit, immutable loan terms (principal, interest rate, and duration) enforced by smart contracts.

This project implements **CollateralVault**, a complete decentralized P2P lending system built with **Solidity `0.8.24`**, **Hardhat**, **Ganache**, **React**, and **ethers.js v6**. The system enforces an on-chain **Loan-to-Value (LTV)** rule at origination, escrows ETH collateral in the contract, tracks fixed-term deadlines, settles principal plus interest on repayment, and permits lenders to seize collateral upon borrower default.

---

## 2. System Design & Architecture

### 2.1 High-Level Architecture
The application consists of three coordinated layers:
1. **Smart Contract Layer (`contracts/`):**
   - **`MockUSD.sol`**: An OpenZeppelin `ERC20` + `Ownable` stablecoin (`mUSD`, 18 decimals) representing the borrowable currency, equipped with owner-restricted `mint()` for deployment seeding and a capped public `faucet()` (`MAX_FAUCET_AMOUNT = 10,000 mUSD`) for local Ganache demonstration.
   - **`CollateralP2PLending.sol`**: The core escrow, LTV enforcement, loan matching, repayment, liquidation, and access-control contract inheriting `Ownable`, `ReentrancyGuard`, and `Pausable`.
2. **Deployment & Testing Layer (`scripts/`, `test/`):**
   - `scripts/deploy.js` deploys both contracts to Ganache (`http://127.0.0.1:8545`, Chain ID `1337`), seeds initial `mUSD` balances to the first four Ganache accounts, and writes contract addresses and ABIs to `frontend/src/contracts/deployment.json`.
   - `test/CollateralP2PLending.test.js` executes 18 automated Mocha/Chai tests covering happy paths, revert conditions, and gas measurements.
3. **Web Frontend Layer (`frontend/`):**
   - A React + Vite dashboard using `ethers.js v6` (`BrowserProvider`) and MetaMask. It provides real-time LTV calculation, two-step ERC-20 `approve` + contract interaction flows, live countdown timers for active loan deadlines, an Owner/Oracle panel, and an on-chain event log viewer.

### 2.2 Loan-to-Value (LTV) Rule & Financial Mechanics
To protect lenders from under-collateralization, `CollateralP2PLending` enforces a configurable `maxLtvBps` (default `7000` basis points = **70.00%**, hard-capped at `MAX_ALLOWED_LTV_BPS = 9000` = 90%) against an owner-managed reference price `ethPriceUsd` (default `2000 * 1e18`, i.e., \$2,000 per ETH).

When a borrower calls `createLoanRequest(principal, interestBps, duration)` while sending `msg.value` wei of ETH:
$$\text{collateralValueUsd} = \frac{\text{msg.value} \times \text{ethPriceUsd}}{10^{18}}$$
$$\text{maxBorrowable} = \frac{\text{msg.value} \times \text{ethPriceUsd} \times \text{maxLtvBps}}{10^{18} \times 10000}$$

If $\text{principal} > \text{maxBorrowable}$, the transaction immediately reverts with `LTVExceeded(principal, maxBorrowable)`. Multiplying before dividing avoids intermediate integer truncation loss.

### 2.3 Interest & Deadline Settlement
Loans use a fixed-term interest model (`interestBps`, capped at `MAX_INTEREST_BPS = 5000` = 50%, and `duration` bounded between `MIN_DURATION = 60s` and `MAX_DURATION = 365 days`).
- **Funding:** When a lender calls `fundLoan(loanId)`, `fundedAt = block.timestamp` and `deadline = block.timestamp + loan.duration`. `SafeERC20.safeTransferFrom` transfers `principal` from lender to borrower.
- **On-Time Repayment:** Before or at `deadline` (`block.timestamp <= loan.deadline`), the borrower calls `repayLoan(loanId)`:
  $$\text{interest} = \frac{\text{principal} \times \text{interestBps}}{10000}, \quad \text{totalRepayment} = \text{principal} + \text{interest}$$
  The contract transfers `totalRepayment` `mUSD` from the borrower to the lender and unlocks the escrowed `collateralAmount` ETH back to the borrower.
- **Default & Collateral Claim:** If `block.timestamp > loan.deadline`, `repayLoan` reverts with `DeadlineExpired`, and the lender can call `claimCollateral(loanId)` to claim the locked ETH.

### 2.4 Access Control & Event Logging
- **Role Model:**
  - `Owner (Admin)`: Protected via OpenZeppelin `Ownable`. Controls `setEthPriceUsd()`, `setMaxLtvBps()`, `pause()`, and `unpause()`.
  - `Borrower`: Any non-paused EOA/contract locking ETH; exclusively authorized to call `cancelLoanRequest()` and `repayLoan()` for their own loans, and prevented from self-funding (`SelfFundingNotAllowed`).
  - `Lender`: Any account other than the borrower; exclusively authorized to call `claimCollateral()` after deadline expiration.
- **Events:** Every state mutation emits an indexed event: `LoanRequested`, `LoanCancelled`, `LoanFunded`, `LoanRepaid`, `CollateralClaimed`, `EthPriceUpdated`, `MaxLtvUpdated`, plus `Paused`/`Unpaused` and `OwnershipTransferred`.

---

## 3. Contract & State-Machine Diagrams

### 3.1 Contract Architecture & Class Diagram
```mermaid
classDiagram
    class Ownable {
        <<OpenZeppelin>>
        +owner() address
        +onlyOwner()
    }
    class ReentrancyGuard {
        <<OpenZeppelin>>
        +nonReentrant()
    }
    class Pausable {
        <<OpenZeppelin>>
        +paused() bool
        +whenNotPaused()
    }
    class MockUSD {
        +uint256 MAX_FAUCET_AMOUNT
        +mint(address to, uint256 amount)
        +faucet(uint256 amount)
    }
    class CollateralP2PLending {
        +IERC20 immutable lendingToken
        +uint256 ethPriceUsd
        +uint16 maxLtvBps
        +uint256 nextLoanId
        -mapping(uint256 => Loan) loans
        +createLoanRequest(principal, interestBps, duration) uint256
        +cancelLoanRequest(loanId)
        +fundLoan(loanId)
        +repayLoan(loanId)
        +claimCollateral(loanId)
        +setEthPriceUsd(newPrice)
        +setMaxLtvBps(newLtvBps)
        +getMaxBorrowable(collateralWei) uint256
        +getRepaymentAmount(loanId) (uint256, uint256, uint256)
    }

    Ownable <|-- MockUSD
    Ownable <|-- CollateralP2PLending
    ReentrancyGuard <|-- CollateralP2PLending
    Pausable <|-- CollateralP2PLending
    CollateralP2PLending --> MockUSD : transfers via SafeERC20
```

### 3.2 Loan Lifecycle State Machine
```mermaid
stateDiagram-v2
    [*] --> Requested : createLoanRequest() [ETH locked, LTV <= maxLtvBps]
    Requested --> Cancelled : cancelLoanRequest() [Borrower only, ETH returned]
    Requested --> Funded : fundLoan() [Lender sends mUSD, sets deadline]
    Funded --> Repaid : repayLoan() [Borrower pays principal+interest <= deadline, ETH returned]
    Funded --> Defaulted : claimCollateral() [Lender only, now > deadline, ETH seized]
    Cancelled --> [*]
    Repaid --> [*]
    Defaulted --> [*]
```

---

## 4. Security Considerations

1. **Reentrancy Protection (`ReentrancyGuard` + CEI Pattern):**
   All functions transferring ETH via low-level `.call{value: ...}("")` (`cancelLoanRequest`, `repayLoan`, `claimCollateral`) or executing external ERC-20 `transferFrom` calls (`fundLoan`, `repayLoan`) are marked `nonReentrant` and strictly follow **Checks-Effects-Interactions (CEI)**: `loan.status` is updated to `Cancelled`, `Repaid`, or `Defaulted` *before* any token or ETH transfer occurs, eliminating reentrancy and double-claim vectors.
2. **Safe ERC-20 Handling:**
   `CollateralP2PLending` wraps token transfers with OpenZeppelin `SafeERC20` (`safeTransferFrom`), safely handling non-standard ERC-20 implementations that omit boolean return values.
3. **Access Control & Circuit Breaker:**
   Sensitive protocol parameters (`ethPriceUsd`, `maxLtvBps`, `pause`/`unpause`) are restricted via `onlyOwner` with sanity bounds (`newEthPriceUsd > 0`, `0 < newMaxLtvBps <= 9000`). When `pause()` is active, `createLoanRequest` and `fundLoan` are halted, while `repayLoan`, `cancelLoanRequest`, and `claimCollateral` remain intentionally unpaused so users are never trapped from settling or withdrawing existing funds.
4. **Input Validation & Arithmetic Safety:**
   Solidity `0.8.24` provides built-in checked arithmetic. Explicit checks reject zero amounts (`ZeroAmount`), out-of-range durations (`InvalidDuration`), excessive interest (`InterestTooHigh`), invalid loan IDs (`LoanNotFound`), self-funding (`SelfFundingNotAllowed`), and packed-type overflows (`AmountExceedsTypeCap` for `uint96` collateral / `uint128` principal).
5. **Known Limitations & Production Recommendations:**
   - *Oracle Centralization:* In this prototype, `ethPriceUsd` is updated by `owner`. In mainnet production, this should be replaced with a decentralized oracle (e.g., Chainlink `AggregatorV3Interface`) with staleness checks.
   - *Price Volatility During Loan Term:* LTV is enforced at origination; an extreme ETH crash during an active loan could leave collateral worth less than debt before deadline expiration. Adding an optional health-factor liquidation threshold would mitigate severe market drawdowns.
   - *Block Timestamp Manipulation:* Miners/validators can influence `block.timestamp` by a few seconds; `MIN_DURATION = 60` ensures short-term manipulation cannot prematurely expire normal loans.

---

## 5. Automated Testing Results

The Mocha/Chai test suite (`test/CollateralP2PLending.test.js`) was executed against Hardhat (`solc 0.8.24`, optimizer `200` runs, `evmVersion: paris`), resulting in **18 passing tests (0 failing)**:
- **Deployment & LTV Calculation (2 tests):** Verifies initial configuration and exact `getMaxBorrowable` / `getCollateralValueUsd` math.
- **Main Function Happy Paths (6 tests):** Verifies `createLoanRequest`, `cancelLoanRequest`, `fundLoan`, `repayLoan` (including exact 5% interest settlement and ETH return), `claimCollateral` after `time.increase`, and owner admin updates.
- **Failure / Revert Cases (9 tests):** Exceeds the 3-case requirement by verifying `LTVExceeded`, `ZeroAmount`, `InvalidDuration`, `InterestTooHigh`, `SelfFundingNotAllowed`, `Unauthorized` (cancel/repay/claim), `DeadlineExpired`, `DeadlineNotReached`, `OwnableUnauthorizedAccount`, `EnforcedPause`, and `InvalidLoanStatus`.
- **Gas Measurement (1 test):** Captures exact transaction receipt gas costs for each primary function.

---

## 6. Gas Cost Measurement & Optimization Analysis

### 6.1 Measured Gas Costs (`hardhat-gas-reporter`)

| Contract / Function | Min Gas | Max Gas | Avg Gas | Notes |
|---|---:|---:|---:|---|
| **Deploy `CollateralP2PLending`** | 1,666,647 | 1,666,659 | **1,666,657** | 2.8% of 60M block limit |
| **Deploy `MockUSD`** | - | - | **697,086** | 1.2% of 60M block limit |
| `createLoanRequest` | 106,872 | 123,972 | **120,766** | 123,972 cold `nextLoanId`; 106,872 warm |
| `fundLoan` | 60,663 | 60,675 | **60,666** | Includes ERC-20 `transferFrom` + 2 slot writes |
| `repayLoan` | 62,678 | 62,690 | **62,684** | Includes ERC-20 `transferFrom` + ETH `.call` |
| `claimCollateral` | 44,981 | 44,993 | **44,986** | Status update + ETH `.call` |
| `cancelLoanRequest` | - | - | **42,396** | Status update + ETH `.call` |
| `setEthPriceUsd` | - | - | **30,117** | Admin price update |
| `setMaxLtvBps` | - | - | **30,219** | Admin LTV update |
| `pause` / `unpause` | 27,736 | 27,774 | **27,755** | Circuit breaker toggle |
| `MockUSD.approve` | - | - | **46,406** | Standard ERC-20 allowance approval |

### 6.2 Gas Optimization Implemented: 3-Slot Struct Storage Packing
In the EVM, each 32-byte storage slot initialized from zero to a non-zero value costs **20,000 gas** (`SSTORE`), and each subsequent cold `SLOAD` costs **2,100 gas**. A naive `Loan` struct declaring `uint256` fields (`borrower`, `collateralAmount`, `lender`, `status`, `interestBps`, `duration`, `principal`, `fundedAt`, `deadline`) would occupy **8 to 9 separate 32-byte slots**.

In `CollateralP2PLending.sol`, `struct Loan` is tightly packed into **3 storage slots (96 bytes total)**:
- **Slot 0 (32 bytes):** `address borrower` (20 B) + `uint96 collateralAmount` (12 B, supports up to $\approx 7.9 \times 10^{10}$ ETH)
- **Slot 1 (31 bytes):** `address lender` (20 B) + `LoanStatus status` (1 B) + `uint16 interestBps` (2 B) + `uint64 duration` (8 B)
- **Slot 2 (32 bytes):** `uint128 principal` (16 B, supports up to $\approx 3.4 \times 10^{20}$ mUSD) + `uint64 fundedAt` (8 B) + `uint64 deadline` (8 B)

**Impact:**
- Eliminates **5 to 6 storage slots** per loan, saving **~100,000–120,000 gas** on `createLoanRequest` (keeping a full collateralized loan creation at just **106,872 gas** warm / **123,972 gas** cold).
- Furthermore, `fundLoan` updates `lender`, `status`, `fundedAt`, and `deadline` across only 2 warm slots (`60,666` avg gas), and `lendingToken` is declared `immutable` (saving `2,100` cold `SLOAD` gas on every `fundLoan` and `repayLoan` call).
- Custom errors (`error LTVExceeded(...)`, etc.) replace long ASCII revert strings, reducing deployment bytecode and runtime revert gas.
