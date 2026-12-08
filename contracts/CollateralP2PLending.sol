// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title CollateralP2PLending
 * @notice Peer-to-Peer lending protocol where borrowers lock ETH as collateral
 *         to borrow an ERC-20 stablecoin (mUSD) subject to an on-chain LTV rule.
 *         Lenders fund requests, earn fixed-term interest on timely repayment,
 *         and can claim the ETH collateral if the borrower misses the deadline.
 */
contract CollateralP2PLending is Ownable, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    enum LoanStatus {
        Requested,
        Funded,
        Repaid,
        Defaulted,
        Cancelled
    }

    /**
     * @dev Gas Optimization: Struct Packing into 3 storage slots (96 bytes total)
     *      instead of 8+ slots, saving ~100,000 gas per loan creation.
     *      Slot 0: borrower (20B) + collateralAmount (12B) = 32B
     *      Slot 1: lender (20B) + status (1B) + interestBps (2B) + duration (8B) = 31B
     *      Slot 2: principal (16B) + fundedAt (8B) + deadline (8B) = 32B
     */
    struct Loan {
        address borrower;
        uint96 collateralAmount;
        address lender;
        LoanStatus status;
        uint16 interestBps;
        uint64 duration;
        uint128 principal;
        uint64 fundedAt;
        uint64 deadline;
    }

    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant MAX_ALLOWED_LTV_BPS = 9_000; // 90% hard safety cap
    uint16 public constant MAX_INTEREST_BPS = 5_000;    // 50% max term interest cap
    uint64 public constant MIN_DURATION = 60;           // 60 seconds minimum (demo-friendly)
    uint64 public constant MAX_DURATION = 365 days;

    IERC20 public immutable lendingToken;

    uint256 public ethPriceUsd; // Price of 1 ETH in mUSD (18 decimals), e.g., 2000 * 1e18
    uint16 public maxLtvBps;    // e.g., 7000 = 70.00%
    uint256 public nextLoanId;

    mapping(uint256 => Loan) private loans;

    // Events for every important state change
    event LoanRequested(
        uint256 indexed loanId,
        address indexed borrower,
        uint256 collateralAmount,
        uint256 principal,
        uint16 interestBps,
        uint64 duration
    );
    event LoanCancelled(uint256 indexed loanId, address indexed borrower, uint256 collateralReturned);
    event LoanFunded(
        uint256 indexed loanId,
        address indexed lender,
        address indexed borrower,
        uint256 principal,
        uint64 fundedAt,
        uint64 deadline
    );
    event LoanRepaid(
        uint256 indexed loanId,
        address indexed borrower,
        address indexed lender,
        uint256 principalPaid,
        uint256 interestPaid,
        uint256 collateralReturned
    );
    event CollateralClaimed(
        uint256 indexed loanId,
        address indexed lender,
        address indexed borrower,
        uint256 collateralClaimed
    );
    event EthPriceUpdated(uint256 oldPriceUsd, uint256 newPriceUsd);
    event MaxLtvUpdated(uint16 oldLtvBps, uint16 newLtvBps);

    // Custom errors for gas efficiency
    error ZeroAddress();
    error ZeroAmount();
    error InvalidDuration(uint64 duration);
    error InterestTooHigh(uint16 interestBps, uint16 maxInterestBps);
    error InvalidParameter();
    error AmountExceedsTypeCap();
    error LTVExceeded(uint256 requestedPrincipal, uint256 maxAllowedPrincipal);
    error LoanNotFound(uint256 loanId);
    error InvalidLoanStatus(LoanStatus current, LoanStatus expected);
    error Unauthorized();
    error SelfFundingNotAllowed();
    error DeadlineExpired(uint64 deadline, uint256 currentTimestamp);
    error DeadlineNotReached(uint64 deadline, uint256 currentTimestamp);
    error EthTransferFailed();

    constructor(
        address _lendingToken,
        uint256 _initialEthPriceUsd,
        uint16 _initialMaxLtvBps,
        address initialOwner
    ) Ownable(initialOwner) {
        if (_lendingToken == address(0)) revert ZeroAddress();
        if (_initialEthPriceUsd == 0) revert InvalidParameter();
        if (_initialMaxLtvBps == 0 || _initialMaxLtvBps > MAX_ALLOWED_LTV_BPS) {
            revert InvalidParameter();
        }

        lendingToken = IERC20(_lendingToken);
        ethPriceUsd = _initialEthPriceUsd;
        maxLtvBps = _initialMaxLtvBps;

        emit EthPriceUpdated(0, _initialEthPriceUsd);
        emit MaxLtvUpdated(0, _initialMaxLtvBps);
    }

    // ==================== Admin / Access Control Functions ====================

    /**
     * @notice Updates the ETH/USD reference price used for LTV checks.
     */
    function setEthPriceUsd(uint256 newEthPriceUsd) external onlyOwner {
        if (newEthPriceUsd == 0) revert InvalidParameter();
        uint256 oldPrice = ethPriceUsd;
        ethPriceUsd = newEthPriceUsd;
        emit EthPriceUpdated(oldPrice, newEthPriceUsd);
    }

    /**
     * @notice Updates the maximum allowed Loan-to-Value ratio in basis points.
     */
    function setMaxLtvBps(uint16 newMaxLtvBps) external onlyOwner {
        if (newMaxLtvBps == 0 || newMaxLtvBps > MAX_ALLOWED_LTV_BPS) {
            revert InvalidParameter();
        }
        uint16 oldLtv = maxLtvBps;
        maxLtvBps = newMaxLtvBps;
        emit MaxLtvUpdated(oldLtv, newMaxLtvBps);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ==================== Core P2P Lending Functions ====================

    /**
     * @notice Borrower locks ETH as collateral and requests a stablecoin loan.
     * @param principal Amount of mUSD requested (18 decimals).
     * @param interestBps Fixed term interest in basis points (e.g., 500 = 5%).
     * @param duration Loan duration in seconds starting from funding time.
     * @return loanId Newly created loan identifier.
     */
    function createLoanRequest(
        uint256 principal,
        uint16 interestBps,
        uint64 duration
    ) external payable whenNotPaused nonReentrant returns (uint256 loanId) {
        if (msg.value == 0 || principal == 0) revert ZeroAmount();
        if (msg.value > type(uint96).max || principal > type(uint128).max) {
            revert AmountExceedsTypeCap();
        }
        if (duration < MIN_DURATION || duration > MAX_DURATION) {
            revert InvalidDuration(duration);
        }
        if (interestBps > MAX_INTEREST_BPS) {
            revert InterestTooHigh(interestBps, MAX_INTEREST_BPS);
        }

        uint256 maxBorrowable = getMaxBorrowable(msg.value);
        if (principal > maxBorrowable) {
            revert LTVExceeded(principal, maxBorrowable);
        }

        loanId = nextLoanId;
        unchecked {
            nextLoanId = loanId + 1;
        }

        loans[loanId] = Loan({
            borrower: msg.sender,
            collateralAmount: uint96(msg.value),
            lender: address(0),
            status: LoanStatus.Requested,
            interestBps: interestBps,
            duration: duration,
            principal: uint128(principal),
            fundedAt: 0,
            deadline: 0
        });

        emit LoanRequested(
            loanId,
            msg.sender,
            msg.value,
            principal,
            interestBps,
            duration
        );
    }

    /**
     * @notice Borrower cancels an unfunded loan request and reclaims their ETH collateral.
     */
    function cancelLoanRequest(uint256 loanId) external nonReentrant {
        if (loanId >= nextLoanId) revert LoanNotFound(loanId);

        Loan storage loan = loans[loanId];
        if (loan.status != LoanStatus.Requested) {
            revert InvalidLoanStatus(loan.status, LoanStatus.Requested);
        }
        if (msg.sender != loan.borrower) revert Unauthorized();

        uint256 collateral = loan.collateralAmount;
        loan.status = LoanStatus.Cancelled;

        emit LoanCancelled(loanId, msg.sender, collateral);

        (bool success, ) = payable(msg.sender).call{value: collateral}("");
        if (!success) revert EthTransferFailed();
    }

    /**
     * @notice Lender funds an open loan request by transferring mUSD to the borrower.
     */
    function fundLoan(uint256 loanId) external whenNotPaused nonReentrant {
        if (loanId >= nextLoanId) revert LoanNotFound(loanId);

        Loan storage loan = loans[loanId];
        if (loan.status != LoanStatus.Requested) {
            revert InvalidLoanStatus(loan.status, LoanStatus.Requested);
        }
        if (msg.sender == loan.borrower) revert SelfFundingNotAllowed();

        uint64 start = uint64(block.timestamp);
        uint64 due = start + loan.duration;

        loan.lender = msg.sender;
        loan.status = LoanStatus.Funded;
        loan.fundedAt = start;
        loan.deadline = due;

        uint256 principal = loan.principal;
        address borrower = loan.borrower;

        emit LoanFunded(loanId, msg.sender, borrower, principal, start, due);

        lendingToken.safeTransferFrom(msg.sender, borrower, principal);
    }

    /**
     * @notice Borrower repays principal + interest before the deadline to unlock ETH collateral.
     */
    function repayLoan(uint256 loanId) external nonReentrant {
        if (loanId >= nextLoanId) revert LoanNotFound(loanId);

        Loan storage loan = loans[loanId];
        if (loan.status != LoanStatus.Funded) {
            revert InvalidLoanStatus(loan.status, LoanStatus.Funded);
        }
        if (msg.sender != loan.borrower) revert Unauthorized();
        if (block.timestamp > loan.deadline) {
            revert DeadlineExpired(loan.deadline, block.timestamp);
        }

        uint256 principal = loan.principal;
        uint256 interest = (principal * loan.interestBps) / BPS_DENOMINATOR;
        uint256 totalRepayment = principal + interest;
        uint256 collateral = loan.collateralAmount;
        address lender = loan.lender;

        loan.status = LoanStatus.Repaid;

        emit LoanRepaid(
            loanId,
            msg.sender,
            lender,
            principal,
            interest,
            collateral
        );

        lendingToken.safeTransferFrom(msg.sender, lender, totalRepayment);

        (bool success, ) = payable(msg.sender).call{value: collateral}("");
        if (!success) revert EthTransferFailed();
    }

    /**
     * @notice Lender claims the locked ETH collateral if the borrower missed the deadline.
     */
    function claimCollateral(uint256 loanId) external nonReentrant {
        if (loanId >= nextLoanId) revert LoanNotFound(loanId);

        Loan storage loan = loans[loanId];
        if (loan.status != LoanStatus.Funded) {
            revert InvalidLoanStatus(loan.status, LoanStatus.Funded);
        }
        if (msg.sender != loan.lender) revert Unauthorized();
        if (block.timestamp <= loan.deadline) {
            revert DeadlineNotReached(loan.deadline, block.timestamp);
        }

        uint256 collateral = loan.collateralAmount;
        address borrower = loan.borrower;

        loan.status = LoanStatus.Defaulted;

        emit CollateralClaimed(loanId, msg.sender, borrower, collateral);

        (bool success, ) = payable(msg.sender).call{value: collateral}("");
        if (!success) revert EthTransferFailed();
    }

    // ==================== View / Helper Functions ====================

    function getLoan(uint256 loanId) external view returns (Loan memory) {
        if (loanId >= nextLoanId) revert LoanNotFound(loanId);
        return loans[loanId];
    }

    function getMaxBorrowable(uint256 collateralWei) public view returns (uint256) {
        return (collateralWei * ethPriceUsd * maxLtvBps) / (uint256(1e18) * BPS_DENOMINATOR);
    }

    function getCollateralValueUsd(uint256 collateralWei) external view returns (uint256) {
        return (collateralWei * ethPriceUsd) / 1e18;
    }

    function getRepaymentAmount(uint256 loanId)
        external
        view
        returns (uint256 principal, uint256 interest, uint256 total)
    {
        if (loanId >= nextLoanId) revert LoanNotFound(loanId);
        Loan storage loan = loans[loanId];
        principal = loan.principal;
        interest = (principal * loan.interestBps) / BPS_DENOMINATOR;
        total = principal + interest;
    }

    function getAllLoans() external view returns (Loan[] memory allLoans) {
        uint256 count = nextLoanId;
        allLoans = new Loan[](count);
        for (uint256 i = 0; i < count; ) {
            allLoans[i] = loans[i];
            unchecked {
                ++i;
            }
        }
    }
}
