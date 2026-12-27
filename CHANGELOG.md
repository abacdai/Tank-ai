# Changelog — Tank-ai combat AI overhaul

## Phase 0 — Đo lường & baseline
- Thêm `scripts/evaluate.ts` + `scripts/lib/evalCore.ts`: benchmark duel 1v1 tất định trên engine thật với 4 đối thủ cố định (`instinct`, `turret`, `chaser`, `random`) và các champion được nạp; mặc định 200 trận/cặp, seed cố định, Elo round-robin; đo win rate, kills/match, hit rate, passive/orbit ticks, lifetime, 0-kill wins; xuất bảng ASCII + `reports/eval-*.json`.
- Thêm `scripts/train-headless.ts`: train không giao diện, log mỗi 10 thế hệ (`lastBest`, `lastAvg`, `killRate`, `winRate`, top-8 `orbitTicks`, `passiveTicks`, `shotsFired`, `hitsLanded`, `stillTicks`), lưu checkpoint brain mỗi 10 gen, tùy chọn `--eval-every N` đánh giá champion mới với `instinctBrain`, ghi runtime.
- Baseline 150 gen × 3 seed (1337/2025/4242) chạy trước khi sửa Trainer; kết quả trong `reports/checkpoints/base-s*/` và `reports/baseline-eval.json`.

## Phase 1 — `PATCH_V2` (bật mặc định; `--patch-v2 off` quay lại legacy)
- **Thay đổi thang fitness & quy mô huấn luyện** — nên **train lại từ đầu (fresh)** hoặc nếu tiếp tục từ brain `localStorage` cũ (`mr_thank_ai_brain_v2`) hãy tăng `mutationBase` vài thế hệ đầu để quần thể thích nghi thang điểm mới:
  - Combat 5 episode/thế hệ thay vì 3 (`EPISODES = 5`; legacy vẫn 3 khi tắt cờ hoặc truyền `episodes`).
  - `COMBAT_ALIVE_COST` 0.1 → 0.35/tick; `KILL_DIST_FACTOR_MIN` 0.2 → 0.75 (max 1.2).
  - Thưởng xếp hạng đầy đủ chỉ khi có ≥ 1 mạng; 0 mạng chỉ còn 25% thưởng xếp hạng và không có thưởng thắng trận (0-kill win vẫn được đếm trong `wins` để theo dõi).
  - `activeFactor = 0` nếu tỉ lệ tick thụ động trong trận > 50%.
- **Phát hiện thụ động (`updatePassivityDetector`)**: cửa sổ 300 tick, không nhận đòn, không bắn khi đã ngắm chuẩn (`LOS && aimErr < 0.5`), khoảng cách tới địch gần nhất giảm < 40px so với đầu cửa sổ, ≤ 3 ô mới; sau grace 60 tick phạt -1.5/tick; bỏ qua khi không có địch, ≤ 1 xe sống hoặc filler; thêm `stats.passiveTicks`.
- **Shaping có trần theo từng trận** (chỉ xe thực, reset mỗi trận): giữ ngắm chuẩn +0.05/tick (trần 40); rút ngắn BFS khi không có LOS +min(6, px × 0.05) (trần 50); né đạn địch thật +8 (trần 48, không tính đạn của chính xe); bắn có chủ đích +1.5 (trần 30); phạt bắn mù -2 giữ nguyên.
- **Đối thủ cứng**: mỗi trận 8 xe gồm 6 xe thực + 1 `instinctBrain()` + 1 champion trong HOF (5 champion mới nhất, cập nhật khi champion đổi); 128 xe thực → 22 trận, trận cuối pad filler; tắt cờ quay lại 16 trận × 8 thực.
- **Chọn champion & bảng đặc tính**: điều kiện dự tuyển cần `hitsLanded >= 1 || kills >= 1` (fallback nếu < 2 ứng viên); `TRAIT_BOARDS.survival` trả 0 khi `kills == 0`.
- **Xoay vòng scenario**: pool 24 bản đồ + 8 spawn cố định theo slot `(generation*7 + episode*13 + matchIndex) % 24` (RNG riêng, không đụng `Math.random` toàn cục).
- **Hồ sơ năng lực**: `passiveTicks` được gộp vào chỉ báo `lazy` (chỉ hiển thị, không tham gia fitness/chọn giống).

*Lưu ý kỹ thuật*: không sửa `src/game/engine.ts` hay `tank-ai.patch`; mọi thay đổi Phase 1 nằm sau cờ `patchV2` và có thể tắt để tái lập hành vi legacy.

### Kết quả đo Phase 1 (150 gen × 3 seed, đánh giá 4200 trận, seed `20261227`, `--matches 200`)

Nguồn: `reports/phase1-eval.json`, `reports/checkpoints/phase1-s{1,2,3}/` (so với `reports/baseline-eval.json` và `reports/checkpoints/base-s{1,2,3}/`).

| Brain (gen 150) | Elo | Win% | Kills/M | Hit% | Passive/M | Orbit/M | Life(s) | vs instinct | vs turret | vs chaser | 0K-Wins |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Base s1 | 1816 | 22.6% | 0.02 | 44.0% | 271.8 | 0.0 | 12.3 | 8.5% | 0.0% | 22.0% | 252 (21.0%) |
| Base s2 | 1577 | 18.7% | 0.00 | 1.6% | 275.8 | 10.2 | 12.1 | 4.0% | 0.0% | 9.0% | 223 (18.6%) |
| Base s3 | 1608 | 22.8% | 0.04 | 31.7% | 272.3 | 93.3 | 12.3 | 10.5% | 0.0% | 23.5% | 227 (18.9%) |
| **Base TB** | **1667** | **21.4%** | **0.02** | **25.8%** | **273.3** | **34.5** | **12.2** | **7.7%** | **0.0%** | **18.2%** | **19.5%** |
| Phase 1 s1 | 1792 | 23.4% | 0.06 | 25.2% | 126.6 | 1.3 | 11.7 | 12.0% | 1.0% | 17.0% | 223 (18.6%) |
| Phase 1 s2 | 1639 | 27.6% | 0.09 | 31.4% | 115.1 | 17.7 | 11.3 | 21.0% | 0.0% | 26.0% | 232 (19.3%) |
| Phase 1 s3 | 1557 | 25.6% | 0.05 | 43.1% | 109.1 | 2.8 | 11.4 | 15.5% | 1.5% | 16.5% | 252 (21.0%) |
| **Phase 1 TB** | **1663** | **25.5%** | **0.06** | **33.2%** | **117.0** | **7.3** | **11.5** | **16.2%** | **0.8%** | **19.8%** | **19.6%** |

- **Cải thiện rõ**: Win% TB 21.4% → 25.5%; Kills/M 0.02 → 0.06 (3.3×); Hit% 25.8% → 33.2%; Passive/M 273.3 → 117.0 (−57%); Orbit/M 34.5 → 7.3 (−79%); tỉ lệ thắng đối thủ cố định tăng (instinct 7.7% → 16.2%, chaser 18.2% → 19.8%, turret 0% → 0.8%). Số trận hoà giảm (TB 788 → 653/1200 mỗi brain), tổng kill toàn vòng tăng 69 → 229.
- **Chưa đạt / còn lệch**: Elo TB gần như đi ngang (1667 → 1663; s1/s3 giảm nhẹ, s2 tăng); 0K-Wins vẫn ~19.6% — phần lớn đến từ đối thủ `random` tự bắn trúng mình (1190 self-hit/1200 trận), 0K-win không tính `random` là 106 (baseline) → 111 (Phase 1); Hit% seed s1 giảm (44% → 25.2%) dù Kills/M tăng; log train top-8 `orbitTicks` trung bình các gen combat tăng (base 11/47/17 → Phase 1 19/103/67) dù eval Orbit/M giảm mạnh; runtime tăng ~1.34× (2.7s → 3.8–4.6s/gen do 5 episode + hard bots).
- **Hướng tiếp**: Phase 2 `HYBRID_ASSIST` (né đạn, bắn đón, an toàn khai hoả) nhắm chuyển hoá hoà/0-kill win thành hạ gục thực sự; Phase 3 `NET_V2` chỉ giữ nếu A/B cải thiện win rate đối thủ cố định.
