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

## Phase 2 — `HYBRID_ASSIST` (mặc định tắt; bật bằng `--hybrid-assist on` / `hybridAssist: true`)
- **Cờ & chế độ**: `HYBRID_ASSIST = false`, `HYBRID_MODE = 'override'`; `resolveHybrid(hybridAssist, hybridMode)` trả `{ active, mode, observe, override }` với `mode ∈ off | override | observe | both` (`normalizeHybridMode`: `ON/default/''` → `override`, giá trị lạ → cảnh báo + `override`; khi tắt cờ hoặc mode `off` thì `mode = 'off'`).
  - `override`: mạng giữ `33 → 24 → 4`; lớp an toàn ghi đè hành động trong trận.
  - `observe`: mạng dùng `40 → 24 → 4`, thêm 7 đặc trưng kỹ năng vào input 33..39, không ghi đè hành động.
  - `both`: vừa quan sát 40 input vừa override.
- **Kỹ năng (`src/ai/skills.ts`)**: mô phỏng đúng hằng số/thứ tự bước của engine thật (không sửa `engine.ts`), scratch dùng chung không cấp phát trong hot loop:
  - `predictBulletPath`: dự đoán đường đạn (TTL, `selfGrace`, tối đa 3 substep, nảy tường offset 0.4, va chạm xe).
  - `dodgeAdvice`: thử lưới 11 lệnh lái bằng `moveTank` thật tới khi đạn hết hại được xe; trả `danger`, `hitTick`, `throttle/turn`, `safe`, `improved`, `evadeAngle`, `horizon`; dừng sớm ở lệnh an toàn đầu tiên (điểm tối đa `horizon + 1`, các lệnh an toàn sau không ghi đè) để giảm ~15–20% chi phí.
  - `leadAim`: giải điểm đón đầu theo vận tốc địch với `BULLET_SPEED`, kiểm tra LOS tới điểm đón; trả `valid`, `los`, `error`, `confidence`, tuổi điểm ngắm...
  - `fireSafety`: mô phỏng phát bắn hiện tại (kể cả dội nòng) xem đạn có quay lại bắn chính mình không; trả `safety ∈ [0,1]`.
- **Override trong `decide`/`createPilot`** (ngưỡng trong `config.ts`):
  - `danger >= HYBRID_DODGE_DANGER_MIN` (0.15) → thay `throttle`/`turn` bằng lệnh né của `dodgeAdvice` (turn kẹp `[-1, 1]`).
  - `fireSafety < HYBRID_FIRE_SAFETY_MIN` (0.35) → cấm khai hoả (kể cả `evilMode`).
  - `leadValid && leadLos && leadConfidence >= 0.6 && |leadError| <= 0.09 && fireSafety >= 0.35` → cho phép bắn đón dù mạng không bật `fire`.
  - `decide` nhận `context.skills` (từ `observe`/`computeHybridSkills`) hoặc tự tính từ trạng thái thô `{ maze, tank, tanks, bullets }` (dùng scratch riêng, không mutate đầu vào).
- **Đặc trưng quan sát 33..39** (`observe`): 33 `danger`, 34–35 `sin/cos evadeAngle` (0 nếu `danger = 0`), 36–37 `sin/cos leadError` (0 nếu không có mục tiêu hợp lệ), 38 `fireSafety`, 39 `leadConfidence`. Chỉ ghi khi `out.length >= 40` hoặc truyền `skillsOut`; `options.skipSkills = true` bỏ qua tính kỹ năng (33..39 = 0, 0..32 giữ nguyên).
- **Gating trong `Trainer`**: hybrid chỉ tính kỹ năng/ghi 7 đặc trưng/override ở giai đoạn Chiến trường (`level === 2`). Giai đoạn Cơ bản/Tìm đường truyền `skipSkills: true` → 7 đặc trưng = 0 và không override, tránh phá huấn luyện ngắm/đi đường. `createPilot`, `NeuralController`, `playDuel`, `validateTournament`, `evaluate.ts` luôn áp dụng cờ (đấu là combat). (`playDuel`/`validateTournament` nhận `hybridAssist`/`hybridMode`/`netSizes`; buffer `inputs` cấp theo input rộng nhất trong các ứng viên.)
- **Mạng tổng quát**: `new NeuralNet(weights = null, sizes = [33, 24, 4])` hỗ trợ 2..8 lớp, mỗi lớp 1..512 nơ-ron, lớp cuối bắt buộc 4 output; lỗi tiếng Việt rõ ràng; `crossover` từ chối khác `sizes`; `toJSON()` lưu `sizes`; `instinctBrain(sizes)` hỗ trợ input ≥ 33 (kể cả 40) và nhiều lớp ẩn (mỗi lớp ẩn ≥ 3); `instinctBrain()` gốc giữ nguyên fingerprint FNV-1a32 `0x203d0fc8`. `resolveNetSizes` trả `[40, 24, 4]` cho `observe`/`both`, `[33, 24, 4]` còn lại.
- **Tương thích & lưu trữ v3**:
  - `resizeBrainInputs(brain, newInputSize, { warn })`: chỉ đổi độ rộng input (trọng số input mới = 0, giữ bias/lớp sau; có cảnh báo trừ `warn: false`).
  - `adaptBrainToSizes(brain, targetSizes, label)`: chỉ chấp nhận chuyển input `33 ↔ 40` khi giữ nguyên lớp ẩn/output; kiến trúc khác báo lỗi rõ.
  - `Trainer.reset`: tự chuyển brain đã lưu/khởi tạo nếu chỉ khác input; không tương thích → cảnh báo + bỏ brain cũ, train lại. `Trainer.inject` chuyển brain theo `netSizes` (lỗi ném ra nếu không tương thích) và trả brain đã chuyển. `TrainScreen.handleImport` lưu bản đã chuyển.
  - `STORAGE_KEY = 'mr_thank_ai_brain_v3'` (`STORAGE_VERSION = 3`), `LEGACY_STORAGE_KEY = 'mr_thank_ai_brain_v2'`; `loadBest()` ưu tiên v3, nếu chưa có thì migrate v2 → v3 (giữ khóa cũ, cảnh báo 1 lần); `clearBest()` xóa cả v3 và v2; `profiles.ts` đọc v3 rồi fallback v2; môi trường không có `localStorage` (Node) được bảo vệ.
- **CLI & kiểm thử**: `scripts/evaluate.ts` thêm `--hybrid-assist on|off --hybrid-mode override|observe|both|off` (chỉ áp dụng cho brain nạp bằng `--brain`, không áp dụng cho legacy/fixed; ghi flags vào JSON/header; champion 33 input khi đánh giá ở `observe`/`both` được tự nới input 33→40 với cảnh báo). `scripts/train-headless.ts` nhận `--hybrid-assist`/`--hybrid-mode`/`--net-v2` và ghi flags vào `summary.json`/checkpoint. `npm run test:skills` (89 case `predictBulletPath` + so sánh `leadAim`/`dodgeAdvice`/`fireSafety` với engine thật) và `npm run test:hybrid` (mạng tổng quát, instinct, resize/adapt, v3/migrate, observe 40, override, `createPilot` với engine thật, Trainer wiring).
- **Lưu ý nâng cấp**: khi bật `observe`/`both` (mạng 40 input), brain 33 input cũ tự nới 33→40 với 7 trọng số mới = 0 (có cảnh báo) — **nên train lại từ đầu** để mạng học 7 đặc trưng mới; nếu tiếp tục từ brain cũ nên tăng `mutationBase` vài thế hệ đầu. Brain có kiến trúc lớp ẩn khác (ví dụ `NET_V2` Phase 3) bị từ chối rõ ràng — cần train mới hoặc nạp đúng kiến trúc. Runtime mỗi quyết định combat tăng do tính kỹ năng (đo combat: override ~8.5–8.7 s/gen, observe ~7.1–7.5 s/gen so với off ~4.1–4.5 s/gen trên 4 core khi chạy đơn; Cơ bản/Tìm đường gần như không đổi nhờ gating).
- **Kết quả đo** (`scripts/evaluate.ts --matches 200 --seed 20261227 --no-legacy`; TB 3 seed; nguồn `reports/phase2-eval-*.json`, checkpoint `reports/checkpoints/phase2-*`):

| Cấu hình (TB 3 seed) | Win% | Kills/M | Hit% | Passive/M | Orbit/M | Life (s) | 0K-W% | 0K-W không tính random | Elo | vs instinct | vs turret | vs chaser | vs random |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Baseline | 21.3 | 0.02 | 26.7 | 273.3 | 34.5 | 12.2 | 19.5 | 106 | 1667 | 7.7 | 0.0 | 18.2 | 99.3 |
| Phase 1 (`PATCH_V2`) | 25.5 | 0.06 | 31.3 | 117.0 | 7.3 | 11.5 | 19.6 | 111 | 1663 | 16.2 | 0.8 | 19.8 | 99.3 |
| Phase 2 `override` (bật) | 26.9 | 0.07 | 29.3 | 141.5 | 52.8 | 11.7 | 20.3 | 134 | 1706 | 21.7 | 0.5 | 29.5 | 99.5 |
| Phase 2 `override` (tắt, A/B cùng champion) | 21.7 | 0.03 | 19.5 | 142.5 | 53.2 | 11.7 | 19.3 | 98 | 1659 | 10.2 | 0.2 | 12.2 | 99.5 |
| Phase 2 `observe` | 27.9 | 0.09 | 24.7 | 59.2 | 10.1 | 10.8 | 19.7 | 115 | 1646 | 16.2 | 0.8 | 16.0 | 98.8 |
| Phase 2 `both` (observe + override) | 33.0 | 0.13 | 27.6 | 59.3 | 10.1 | 10.9 | 20.1 | 127 | 1695 | 28.2 | 2.2 | 32.2 | 99.3 |

  - **Giao thức huấn luyện**: `override` = seed 1337/2025/4242 (`phase2-override-s{1,2,3}`, train bằng `--hybrid-assist on --hybrid-mode override`, mạng 33→24→4); `observe` = seed 1337/2025/777 (`phase2-observe-s{1,2,4}`, train bằng `--hybrid-assist on --hybrid-mode observe`, mạng 40→24→4); `both` = đánh giá lại đúng 3 champion `observe` với `--hybrid-mode both` (không train lại). Mỗi cấu hình: 200 trận/cặp, 3 neural + 3 đối thủ cố định (turret, chaser, random) + instinct; `reports/phase2-eval-override.json`, `reports/phase2-eval-override-off.json`, `reports/phase2-eval-observe.json`, `reports/phase2-eval-both.json`.
  - **Kết luận**: `both` là chế độ tốt nhất khi bật cờ — Win% 33.0% (+7.5 điểm so Phase 1, +11.7 so baseline), Kills/M 0.13 (gấp 2 Phase 1), thắng `instinct` 16.2% → 28.2%, thắng `chaser` 19.8% → 32.2%, thắng `turret` 0.8% → 2.2%, Elo 1663 → 1695, Passive/M 117.0 → 59.3 (−49%), Orbit/M 7.3 → 10.1, tự bắn trúng mình 84 → 63, 0K-win không tính `random` 111 → 127 (theo seed: s1 34.1% Elo 1837, s2 30.7% Elo 1603, s4 34.2% Elo 1646). Đề xuất: bật `hybridAssist` với `hybridMode = 'both'` (mặc định vẫn TẮT).
  - **`override` A/B bật/tắt trên cùng champion**: bật rõ ràng có lợi — Win% 26.9 vs 21.7, vs instinct 21.7 vs 10.2, Kills/M 0.069 vs 0.028, 0K-win không tính random 134 vs 98, self-hit 52 vs 76, Elo 1706 vs 1659; nhưng Orbit/M (52.8) và Passive/M (141.5) tệ hơn Phase 1 (7.3 / 117.0) vì override né đạn làm xe lượn quanh đạn; Hit% 29.3 thấp hơn Phase 1 (31.3).
  - **`observe` một mình**: Win% tăng (27.9%) và giảm thụ động/orbit mạnh nhất (Passive/M 117.0 → 59.2, Orbit/M 10.1), trận quyết định nhiều hơn (hoà 653 → 522, số chết 723 → 1028, self-hit 120) nhưng tỉ lệ thắng `instinct` (16.2%) và `chaser` (16.0%) chưa cải thiện so Phase 1, Elo 1646 (giảm nhẹ), Hit% 24.7 (bắn nhiều hơn: 1282 phát vs 731; tổng phát trúng 229 → 317).
  - **0K-Wins**: vẫn ~20% ở mọi cấu hình vì đối thủ `random` tự bắn trúng mình (khoảng 199/200 trận thắng `random` là 0 kill); không tính `random` là 106 (baseline) → 111 (Phase 1) → 127 (`both`), chưa ≈ 0 vì `instinct`/`turret`/`chaser` vẫn tự nổ do đạn nảy tường hoặc hoà hết giờ.
  - **Hạn chế / lưu ý**: (1) seed `observe` 4242 (`phase2-observe-s3`) kẹt ở giai đoạn Tìm đường cả 150 thế hệ (không vào combat, 0 phát bắn, 0 kill; `reports/phase2-eval-observe-stuck.json`: Win% 27.9%, vs instinct 6.5%, vs chaser 4.5%, 223 0K-win trong đó 199 trận thắng `random`, Elo 1743) — do mạng 40 input đổi dòng RNG khởi tạo/đột biến nên seed này trượt cổng ra khỏi navigation; seed thay thế 777 (`phase2-observe-s4`, vào combat từ gen 50) được đưa vào TB, s3 báo cáo riêng và không tính vào TB. (2) Trong `evaluate.ts`, mạng 40 input luôn nhận 7 đặc trưng kỹ năng (hợp đồng input của mạng) nên không có A/B "tắt cờ" cho phần observe; chỉ phần override có A/B bật/tắt. (3) Runtime train (6 job song song trên 4 core): override 8.7–10.9 s/gen, observe 6.0–10.3 s/gen cho cả 150 gen gồm navigation/basics; đo riêng 1 job combat: override ~8.5–8.7 s/gen, observe ~7.1–7.5 s/gen, off ~4.1–4.5 s/gen.

*Lưu ý kỹ thuật*: không sửa `src/game/engine.ts` hay `tank-ai.patch`; mọi thay đổi Phase 2 nằm sau cờ `hybridAssist`/`hybridMode` và có thể tắt hoàn toàn (`hybridAssist: false` / `--hybrid-assist off`) để quay lại hành vi Phase 1.

## Phase 3 — `NET_V2` (mặc định TẮT; bật bằng `--net-v2 on` / `netV2: true`) — KHÔNG bật mặc định vì A/B không cải thiện
- **Cờ & cấu hình**: `DEFAULT_NET_V2 = false`, `DEFAULT_NET_V2_HIDDEN = [48, 24]` trong `src/ai/config.ts`. `resolveNetSizes({ hybridAssist, hybridMode, netV2, netV2Hidden })`: tắt → `[input, 24, 4]`; bật → `[input, ...netV2Hidden, 4]` (mặc định `[40, 48, 24, 4]` cho observe/both, `[33, 48, 24, 4]` cho override/off). `netV2Hidden` tuỳ chọn: 1..6 lớp ẩn, mỗi lớp số nguyên 1..512; sai → lỗi tiếng Việt `netV2Hidden không hợp lệ...`; tắt `netV2` thì bỏ qua `netV2Hidden`. `Trainer` nhận `netV2`, `netV2Hidden`; `scripts/train-headless.ts` nhận `--net-v2 on|off` (help có mô tả); `scripts/evaluate.ts` không cần cờ riêng vì brain mang sẵn `sizes`.
- **Mạng & tương thích**: dùng `NeuralNet` tổng quát sẵn có (`forward`, `clone`, `cloneMutated`, `crossover` từ chối khác `sizes`, `toJSON/fromJSON` lưu `sizes`, `instinctBrain(sizes)`); brain NET_V2 lưu/nạp qua storage v3. `adaptBrainToSizes` từ chối brain Phase 2 `[40-24-4]` khi cần `[40-48-24-4]` (và ngược lại) bằng lỗi nêu cả hai kiến trúc + hướng train lại; brain NET_V2 33 input vẫn nới 33→40 khi cần. `Trainer.reset` gặp brain không tương thích → cảnh báo `Bỏ qua bộ não đã lưu: ... không tương thích ...` + train lại từ đầu (gen 1, level 0); `Trainer.inject` ném lỗi và giữ nguyên champion.
- **Kiểm thử**: thêm mục `testNetV2` trong `scripts/test-hybrid.ts`: `resolveNetSizes` (33/40 × netV2/netV2Hidden/lỗi), `forward`/`clone`/`cloneMutated`/`crossover`/`toJSON`/`fromJSON` cho `[40, 48, 24, 4]`, từ chối chuyển đổi Phase 2 ↔ NET_V2 rõ ràng, `Trainer` với `netV2`/`netV2Hidden`/resume brain cũ/inject.
- **Huấn luyện**: 150 thế hệ × 4 seed (2025, 777, 4242, 1338; cờ `--hybrid-assist on --hybrid-mode both --net-v2 on`), checkpoint `reports/checkpoints/phase3-netv2-s{2,3,4,5}/`; runtime 8.1–13.0 s/gen (3–4 job song song trên 4 core; Phase 2 observe 6.0–10.3 s/gen). Seed 1337 (`phase3-netv2-s1`) kẹt ở giai đoạn Tìm đường cả 150 thế hệ (không vào combat) — báo cáo riêng ở `reports/phase3-eval-netv2-stuck.json` (Win% 37.6%, 0.045 kills/trận, 68 phát bắn, Elo 1813; không tính vào TB); seed 1338 (`s5`) thay thế.
- **Kết quả đo** (`scripts/evaluate.ts --matches 200 --seed 20261227 --no-legacy --hybrid-assist on --hybrid-mode both`; nguồn `reports/phase3-eval-netv2.json`, `reports/phase3-eval-netv2-stuck.json`):

| Cấu hình | Win% | Kills/M | Hit% | Passive/M | Orbit/M | Life (s) | 0K-W% | 0K-W không tính random | Elo | vs instinct | vs turret | vs chaser | vs random |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Phase 2 `both` (n=3) | 33.0 | 0.13 | 27.6 | 59.3 | 10.1 | 10.9 | 20.1 | 127 | 1695 | 28.2 | 2.2 | 32.2 | 99.3 |
| Phase 2 `observe` (n=3) | 27.9 | 0.09 | 24.7 | 59.2 | 10.1 | 10.8 | 19.7 | 115 | 1646 | 16.2 | 0.8 | 16.0 | 98.8 |
| Phase 3 `NET_V2` + `both` (n=4) | 23.8 | 0.07 | 46.5 | 126.1 | 18.2 | 12.0 | 17.5 | 187 | 1653 | 20.3 | 1.4 | 26.4 | 99.1 |

  - Theo seed Phase 3: s2 (2025) Win% 20.3, K/M 0.035, Hit% 25.7, Elo 1815, vs instinct 11.5%, vs chaser 22.0%; s3 (777) Win% 24.4, K/M 0.078, Hit% 54.0, Elo 1651, vs instinct 20.5%, vs chaser 27.5%; s4 (4242) Win% 25.7, K/M 0.080, Hit% 58.9, Elo 1596, vs instinct 25.5%, vs chaser 26.5%; s5 (1338) Win% 25.0, K/M 0.072, Hit% 47.0, Elo 1550, vs instinct 23.5%, vs chaser 29.5%. So cùng seed với Phase 2 `both`: seed 2025 giảm 30.7% → 20.3%, seed 777 giảm 34.2% → 24.4%.
  - **Quyết định**: KHÔNG giữ NET_V2 làm mặc định — tỉ lệ thắng trước đối thủ cố định giảm rõ (tổng Win% 23.8% vs 33.0%; vs instinct 20.3% vs 28.2%; vs chaser 26.4% vs 32.2%; vs turret 1.4% vs 2.2%), Kills/M giảm (0.066 vs 0.132), Elo giảm (1653 vs 1695), Passive/M và Orbit/M tăng (126.1/18.2 vs 59.3/10.1), hoà nhiều hơn (847 vs 522). Hit% cao hơn (46.5% vs 27.6%) chỉ vì bắn ít hơn nhiều (798 phát vs 1730; tổng phát trúng 371 vs 477). Fitness combat âm sâu hơn (avg −3.1k…−3.9k so với −3.0k của Phase 2) và thêm 1 seed kẹt ở Tìm đường. Cờ `NET_V2` giữ trong code, mặc định TẮT; kiến trúc khuyến nghị vẫn là Phase 2 `both` với `[40, 24, 4]`.
- **Lưu ý nâng cấp**: brain NET_V2 `[40-48-24-4]` không nạp được vào cấu hình mặc định `[40-24-4]` (và ngược lại) — `Trainer.reset` cảnh báo và train lại từ đầu; `Trainer.inject`/`adaptBrainToSizes` báo lỗi. Nếu tự bật `netV2`, phải train mới từ đầu (hoặc resume đúng kiến trúc NET_V2); không dùng brain Phase 2 đã lưu. Brain NET_V2 vẫn dùng chung storage v3 (kèm `sizes`).

*Lưu ý kỹ thuật*: không sửa `src/game/engine.ts` hay `tank-ai.patch`; mọi thay đổi Phase 3 nằm sau cờ `netV2`/`netV2Hidden` (mặc định tắt) và không ảnh hưởng hành vi Phase 2 khi tắt cờ.
