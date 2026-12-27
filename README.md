# Tank-ai

Game bắn xe tăng + huấn luyện AI bằng giải thuật tiến hoá (GA) trên engine vật lý thật (`src/game/engine.ts`).

## Cấu trúc chính

- `src/game/engine.ts` — lõi vật lý mê cung/xe/đạn (không sửa trong đợt nâng cấp AI).
- `src/ai/brain.js` — mạng nơ-ron feedforward cấu hình được (`sizes`, mặc định `33 → 24 → 4`; hybrid observe dùng `40 → 24 → 4`), `observe`/`decide`/`createPilot`, lưu/nạp brain v3 (`mr_thank_ai_brain_v3`, tự migrate từ v2).
- `src/ai/skills.ts` — Phase 2 kỹ năng hybrid: `predictBulletPath`, `dodgeAdvice`, `leadAim`, `fireSafety` (mô phỏng đúng engine, scratch tái sử dụng).
- `src/ai/trainer.js` — `Trainer` (3 giai đoạn Cơ bản → Tìm đường → Chiến trường), fitness, chọn lọc, HOF champion.
- `src/ai/config.ts` — cờ & tham số từng phase (`PATCH_V2`, `HYBRID_ASSIST`, `HYBRID_MODE`, `NET_V2`, ...).
- `src/components/TrainScreen.tsx` — màn hình train/battle royale.
- `scripts/train-headless.ts` — train không giao diện, checkpoint & log.
- `scripts/evaluate.ts` (+ `scripts/lib/evalCore.ts`) — benchmark tất định với đối thủ cố định, xuất Elo/bảng ASCII/JSON.
- `scripts/test-skills.ts`, `scripts/test-hybrid.ts` — unit/integration test Phase 2.

## Chạy nhanh

```bash
npm run lint
npm run build
npm run test:skills
npm run test:hybrid
npx tsx scripts/evaluate.ts --brain reports/checkpoints/base-s1/gen-150.json --matches 200 --no-legacy
npx tsx scripts/train-headless.ts --gens 150 --seed 1337 --label phase1-s1 --patch-v2 on --eval-every 10 --quiet
npx tsx scripts/train-headless.ts --gens 150 --seed 1337 --label phase2-observe-s1 --hybrid-assist on --hybrid-mode observe --eval-every 10 --quiet
npx tsx scripts/evaluate.ts --brain reports/checkpoints/phase2-observe-s1/gen-150.json --matches 200 --seed 20261227 --hybrid-assist on --hybrid-mode observe --no-legacy
```

## Phase 2 — `HYBRID_ASSIST` (mặc định tắt; bật bằng `hybridAssist: true` / `--hybrid-assist on`)

- Cờ: `hybridAssist` (mặc định `false`), `hybridMode` (mặc định `override`; hợp lệ `off | override | observe | both`).
  - `override`: mạng vẫn `33 → 24 → 4`; lớp an toàn override hành động trong trận: `danger >= HYBRID_DODGE_DANGER_MIN` (0.15) → dùng lệnh né của `dodgeAdvice` thay throttle/turn; `fireSafety < HYBRID_FIRE_SAFETY_MIN` (0.35) → chặn bắn (kể cả `evilMode`); đủ điều kiện bắn đón (`leadValid && leadLos && leadConfidence >= 0.6 && |leadError| <= 0.09 && fireSafety >= 0.35`) → cho phép bắn dù mạng không bắn.
  - `observe`: thêm 7 đặc trưng kỹ năng vào input 33..39 (`danger`, `sin/cos evadeAngle`, `sin/cos leadError`, `fireSafety`, `leadConfidence`) → mạng `40 → 24 → 4`; không override hành động.
  - `both`: vừa `observe` (40 input) vừa `override`.
  - `off` (hoặc `hybridAssist: false`): tắt hoàn toàn, quay lại hành vi mạng thuần (với mạng 33 input; mạng 40 input luôn nhận 7 đặc trưng kỹ năng vì đó là hợp đồng input của mạng, xem lưu ý dưới).
- Trong `Trainer`, hybrid chỉ can thiệp/ghi đặc trưng ở giai đoạn Chiến trường (level 2); Cơ bản/Tìm đường giữ 7 đặc trưng = 0 và không override để không phá huấn luyện ngắm/đi đường. `createPilot` (game) và `evaluate.ts` luôn áp dụng đúng cờ.
- CLI `scripts/evaluate.ts` và `scripts/train-headless.ts` nhận `--hybrid-assist on|off --hybrid-mode override|observe|both|off`; cờ chỉ áp dụng cho brain neural (`--brain`), không áp dụng cho đối thủ cố định/legacy. Champion 33 input khi đánh giá bằng `observe`/`both` được tự nới input 33→40 (7 trọng số mới = 0, có cảnh báo).
- Kiến trúc mạng tổng quát: `new NeuralNet(weights, sizes)` hỗ trợ 2..8 lớp, mỗi lớp 1..512 nơ-ron, output bắt buộc 4; `toJSON()` lưu `sizes`; `crossover` từ chối khác kiến trúc; `adaptBrainToSizes` chỉ chuyển input `33↔40` khi giữ nguyên lớp ẩn/output, kiến trúc khác báo lỗi rõ.
- Lưu trữ v3: `STORAGE_KEY = mr_thank_ai_brain_v3`, `STORAGE_VERSION = 3`; `loadBest()` ưu tiên v3, tự migrate từ `mr_thank_ai_brain_v2` (giữ khóa cũ, cảnh báo 1 lần); `clearBest()` xóa cả hai khóa; `profiles.ts` fallback nạp brain v3 rồi v2 khi chưa có danh sách hồ sơ.
- Kết quả đo Phase 2 (200 trận/cặp, seed 20261227, TB 3 seed; chi tiết + hạn chế trong `CHANGELOG.md`): `both` tốt nhất — Win% 33.0% (Phase 1: 25.5%), thắng `instinct` 28.2% (16.2%), thắng `chaser` 32.2% (19.8%), Kills/M 0.13 (0.06), Passive/M 59.3 (117.0), Elo 1695 (1663). `override` có A/B bật/tắt rõ ràng trên cùng champion: Win% 26.9% vs 21.7%, thắng `instinct` 21.7% vs 10.2%, Kills/M 0.069 vs 0.028. `observe` một mình: Win% 27.9%, Passive/M 59.2, Orbit/M 10.1 nhưng Elo 1646 và tỉ lệ thắng `instinct`/`chaser` ngang Phase 1. Khuyến nghị: bật cờ với `hybridMode = 'both'`.
- Lưu ý: trong `createPilot` và `evaluate.ts`, mạng 40 input luôn được nạp 7 đặc trưng kỹ năng kể cả khi `hybridAssist` tắt (không có A/B "tắt cờ" cho phần observe); cờ chỉ điều khiển phần override. Seed `phase2-observe-s3` (4242) kẹt ở giai đoạn Tìm đường và không được tính vào bảng TB (seed 777 thay thế).

## Lưu ý khi nâng cấp từ bản cũ (Phase 1+)

Phase 1 (`PATCH_V2`, bật mặc định) thay đổi thang fitness và tăng số episode 3 → 5, thêm phát hiện thụ động, shaping có trần và đối thủ cứng trong combat. Nếu tiếp tục train từ brain đã lưu trong `localStorage` (`mr_thank_ai_brain_v2`) hoặc JSON cũ, nên **train lại từ đầu** hoặc tăng `mutationBase` trong vài thế hệ đầu để quần thể làm quen thang điểm mới. Tắt cờ (`patchV2: false` / `--patch-v2 off`) để tái lập hành vi legacy. Xem chi tiết trong `CHANGELOG.md`.

Phase 2 (`HYBRID_ASSIST`, mặc định tắt) giữ hành vi cũ khi tắt cờ. Khi bật `observe`/`both` (mạng 40 input) hoặc `override` (dùng kỹ năng), brain cũ vẫn nạp được: brain 33 input tự nới 33→40 với trọng số mới = 0 (có cảnh báo, nên train lại từ đầu để mạng học 7 đặc trưng mới). Brain có kiến trúc lớp ẩn khác (ví dụ `NET_V2`) sẽ bị từ chối rõ ràng — cần train mới hoặc nạp đúng kiến trúc; `Trainer` khi `resume` gặp brain không tương thích sẽ cảnh báo và quên brain đó để train lại. Xem chi tiết trong `CHANGELOG.md`.
