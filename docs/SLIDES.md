# Nội Dung Thuyết Trình (10 Slides)
**Đề tài 11: Peer-to-Peer Lending with Collateral (Cho vay ngang hàng có thế chấp)**

---

## Slide 1: Trang bìa (Title Slide)
- **Tiêu đề:** Hệ thống Cho vay Ngang hàng Có Thế chấp ETH (Peer-to-Peer Lending with Collateral)
- **Tên dự án:** CollateralVault P2P Lending
- **Công nghệ cốt lõi:** Solidity `0.8.24` · Hardhat · Ganache · OpenZeppelin · React + Vite · ethers.js v6 · MetaMask
- **Mục tiêu:** Xây dựng giao thức cho vay ngang hàng phi tập trung đảm bảo an toàn tài sản thế chấp, minh bạch sự kiện on-chain và tối ưu chi phí gas.

---

## Slide 2: Bối cảnh & Bài toán đặt ra (Problem & Motivation)
- **Nhu cầu thực tế:**
  - *Người vay (Borrower):* Sở hữu `ETH`, cần thanh khoản stablecoin (`mUSD`) để chi tiêu/đầu tư nhưng **không muốn bán mất ETH**.
  - *Người cho vay (Lender):* Có nguồn `mUSD` nhàn rỗi, muốn hưởng **lãi suất cố định theo kỳ hạn** với rủi ro thấp nhờ tài sản thế chấp khóa trên blockchain.
- **Vấn đề khi cho vay truyền thống / không thế chấp:** Rủi ro bùng nợ, thiếu minh bạch, phụ thuộc trung gian.
- **Giải pháp Smart Contract:** Tự động hóa ký quỹ (escrow) ETH, kiểm tra tỷ lệ vay an toàn (LTV) và cho phép thu giữ tài sản thế chấp ngay khi quá hạn mà không cần bên thứ ba.

---

## Slide 3: Kiến trúc tổng quan hệ thống (System Architecture)
Hệ thống gồm 3 tầng liên kết chặt chẽ:
1. **Tầng Smart Contract (`contracts/`):**
   - `MockUSD.sol`: Token stablecoin ERC-20 (`mUSD`, 18 decimals) có `mint` (Owner) và `faucet` phục vụ demo.
   - `CollateralP2PLending.sol`: Hợp đồng lõi quản lý thế chấp ETH, kiểm tra LTV, giải ngân, trả nợ, thanh lý và phân quyền.
2. **Tầng Blockchain & Kiểm thử (`Ganache` + `Hardhat`):**
   - Mạng Ganache local (`http://127.0.0.1:8545`, Chain ID `1337`).
   - Script `scripts/deploy.js` tự động triển khai, cấp vốn mẫu và đồng bộ ABI/địa chỉ cho frontend.
3. **Tầng Giao diện Web (`frontend/`):**
   - React + `ethers.js v6` kết nối trực tiếp ví **MetaMask** (thanh đo LTV thời gian thực, đếm ngược deadline, bảng Admin/Oracle và nhật ký sự kiện).

---

## Slide 4: Thiết kế Smart Contract & Quy tắc LTV (LTV Rule)
- **Cơ chế định giá thế chấp:**
  - Tham số mặc định: `ethPriceUsd = 2000 * 1e18` ($2,000 / 1 ETH), `maxLtvBps = 7000` (**70.0%**), trần an toàn tối đa `90%`.
- **Công thức kiểm tra Loan-to-Value (LTV):**
  $$\text{maxBorrowable} = \frac{\text{collateralWei} \times \text{ethPriceUsd} \times \text{maxLtvBps}}{10^{18} \times 10000}$$
- **Ví dụ minh họa:**
  - Khóa `1 ETH` (trị giá `$2,000`) → Vay tối đa **`1,400 mUSD`** (70% LTV).
  - Yêu cầu `1,000 mUSD` (50% LTV) → **Hợp lệ**.
  - Yêu cầu `1,600 mUSD` (80% LTV) → **Revert ngay lập tức** với lỗi `LTVExceeded(1600e18, 1400e18)`.

---

## Slide 5: Vòng đời khoản vay & Sự kiện (Loan Lifecycle & Events)
Khoản vay đi qua 5 trạng thái (`enum LoanStatus`):
1. **`Requested`** — `createLoanRequest()` (payable): Khóa ETH vào contract, phát event `LoanRequested`.
2. **`Cancelled`** — `cancelLoanRequest()`: Chỉ Borrower hủy khi chưa ai cho vay, nhận lại ETH (`LoanCancelled`).
3. **`Funded`** — `fundLoan()`: Lender chuyển `principal` mUSD cho Borrower, bắt đầu tính `deadline = block.timestamp + duration` (`LoanFunded`).
4. **`Repaid`** — `repayLoan()`: Borrower trả `principal + interest` trước `deadline` → nhận lại ETH thế chấp (`LoanRepaid`).
5. **`Defaulted`** — `claimCollateral()`: Nếu quá `deadline`, Lender thu giữ toàn bộ ETH thế chấp (`CollateralClaimed`).

---

## Slide 6: Phân quyền & An toàn bảo mật (Access Control & Security)
- **Phân quyền rõ ràng (`Ownable` & Role checks):**
  - `onlyOwner`: Chỉ Owner cập nhật `ethPriceUsd`, `maxLtvBps`, `pause()` / `unpause()`.
  - `Borrower` / `Lender`: Chỉ đúng chủ thể mới được hủy, trả nợ hoặc đòi tài sản; chặn tự cho chính mình vay (`SelfFundingNotAllowed`).
- **Phòng chống tấn công phổ biến:**
  - **Reentrancy:** Kết hợp OpenZeppelin `ReentrancyGuard` (`nonReentrant`) + mẫu **Checks-Effects-Interactions (CEI)** (đổi `status` trước khi chuyển ETH/token).
  - **ERC-20 không chuẩn:** Dùng `SafeERC20.safeTransferFrom`.
  - **Ngắt khẩn cấp an toàn (`Pausable`):** Tạm dừng mở khoản vay mới khi có sự cố, nhưng vẫn mở `repayLoan` / `cancelLoanRequest` / `claimCollateral` để người dùng không bị kẹt tiền.

---

## Slide 7: Kết quả Kiểm thử tự động (Automated Testing)
Chạy `npx hardhat test` đạt **18/18 test cases PASS** (Solidity `0.8.24`, Optimizer `200` runs):
- **Kiểm thử cấu hình & LTV (2 tests):** Kiểm tra khởi tạo và tính toán `getMaxBorrowable`.
- **Kiểm thử luồng chính (6 tests):** Tạo vay, hủy vay, giải ngân, trả gốc + 5% lãi đúng hạn, tua thời gian `time.increase` để đòi tài sản quá hạn, cập nhật Oracle/LTV/Pause.
- **Kiểm thử 9 tình huống lỗi `revert` (9 tests — vượt yêu cầu tối thiểu 3):**
  - Vượt mức LTV (`LTVExceeded`), số lượng bằng 0 (`ZeroAmount`), thời hạn/lãi sai biên (`InvalidDuration`, `InterestTooHigh`)
  - Tự cho vay (`SelfFundingNotAllowed`), sai quyền (`Unauthorized`, `OwnableUnauthorizedAccount`)
  - Trả nợ quá hạn (`DeadlineExpired`), đòi tài sản trước hạn (`DeadlineNotReached`), thao tác khi `Paused` (`EnforcedPause`), sai trạng thái (`InvalidLoanStatus`).

---

## Slide 8: Đo lường & Tối ưu Gas (Gas Analysis & Optimization)
**Bảng chi phí Gas đo thực tế (`hardhat-gas-reporter`):**
| Hàm / Thao tác | Min Gas | Max Gas | Trung bình |
|---|---:|---:|---:|
| Deploy `CollateralP2PLending` | 1,666,647 | 1,666,659 | **1,666,657** |
| `createLoanRequest` | 106,872 | 123,972 | **120,766** |
| `fundLoan` | 60,663 | 60,675 | **60,666** |
| `repayLoan` | 62,678 | 62,690 | **62,684** |
| `claimCollateral` | 44,981 | 44,993 | **44,986** |
| `cancelLoanRequest` | - | - | **42,396** |

**Kỹ thuật tối ưu nổi bật — 3-Slot Struct Storage Packing:**
- Gom 9 trường dữ liệu của `struct Loan` vừa khít vào **3 ô nhớ 32-byte (96 bytes)** (`address + uint96`, `address + uint8 + uint16 + uint64`, `uint128 + uint64 + uint64`) thay vì 8–9 ô nhớ.
- Giảm 5–6 thao tác `SSTORE` khởi tạo (20,000 gas/ô), **tiết kiệm ~100,000+ gas** mỗi lần tạo khoản vay; kết hợp `immutable lendingToken` và **Custom Errors**.

---

## Slide 9: Kịch bản Demo trực tiếp trên Ganache & MetaMask
Thực hiện trực tiếp trên `http://localhost:5173` với 3 ví Ganache:
1. **Demo lỗi LTV (Account 2 - Borrower):** Khóa `1 ETH`, thử vay `1,600 mUSD` → UI báo đỏ 80% > 70% và giao dịch bị Smart Contract revert `LTVExceeded`.
2. **Tạo khoản vay hợp lệ:** Khóa `1 ETH`, vay `1,000 mUSD`, lãi `5%`, hạn `120s` → trạng thái **`Requested`**, ví Borrower còn `999 ETH`.
3. **Giải ngân (Account 3 - Lender):** Bấm `Approve & Fund` → trạng thái chuyển **`Funded`**, đồng hồ đếm ngược chạy.
4. **Hoàn tất chu trình:**
   - Trả nợ đúng hạn → **`Repaid`** (Lender nhận `1,050 mUSD`, Borrower lấy lại `1 ETH`).
   - Hoặc đợi quá hạn `60s` → **`Defaulted`** (Lender bấm `Claim ETH Collateral` thu giữ ETH).

---

## Slide 10: Kết luận & Hướng phát triển (Conclusion & Future Work)
- **Kết luận:**
  - Đáp ứng đầy đủ toàn bộ yêu cầu đề tài 11: Smart Contract Solidity `0.8.x`, triển khai Ganache, LTV rule, phân quyền & sự kiện đầy đủ, 18 test tự động, Web React + ethers.js + MetaMask, báo cáo phân tích bảo mật & tối ưu gas.
- **Hạn chế hiện tại:**
  - Giá ETH/USD đang cập nhật thủ công từ Owner (tập trung hóa).
  - Chưa có cơ chế thanh lý sớm giữa kỳ nếu giá ETH giảm sốc trước deadline.
- **Hướng phát triển:**
  - Tích hợp **Chainlink Price Feed** phi tập trung, bổ sung ngưỡng thanh lý theo Health Factor và hỗ trợ nhiều loại tài sản thế chấp (WBTC, ERC-20).
