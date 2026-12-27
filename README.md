# Tank-ai

Game bắn xe tăng + huấn luyện AI bằng giải thuật tiến hoá (GA) trên engine vật lý thật (`src/game/engine.ts`).

## Cấu trúc chính

- `src/game/engine.ts` — lõi vật lý mê cung/xe/đạn (không sửa trong đợt nâng cấp AI).
- `src/ai/brain.js` — mạng nơ-ron feedforward cấu hình được (`sizes`, mặc định `33 → 24 → 4`; hybrid observe dùng `40 → 24 → 4`; `NET_V2` dùng `[input, 48, 24, 4]`), `observe`/`decide`/`createPilot`, lưu/nạp brain v3 (`mr_thank_ai_brain_v3`, tự migrate từ v2).
- `src/ai/skills.ts` — Phase 2 kỹ năng hybrid: `predictBulletPath`, `dodgeAdvice`, `leadAim`, `fireSafety` (mô phỏng đúng engine, scratch tái sử dụng).
- `src/ai/trainer.js` — `Trainer` (3 giai đoạn Cơ bản → Tìm đường → Chiến trường; bật `strictBasics` → chế độ "Cơ bản khắt khe"), fitness, chọn lọc, HOF champion.
- `src/ai/config.ts` — cờ & tham số từng phase (`PATCH_V2`, `HYBRID_ASSIST`, `HYBRID_MODE`, `NET_V2`, ...).
- `src/components/TrainScreen.tsx` — màn hình train/battle royale.
- `scripts/train-headless.ts` — train không giao diện, checkpoint & log.
- `scripts/evaluate.ts` (+ `scripts/lib/evalCore.ts`) — benchmark tất định với đối thủ cố định, xuất Elo/bảng ASCII/JSON.
- `scripts/test-skills.ts`, `scripts/test-hybrid.ts` — unit/integration test Phase 2 + Phase 3 NET_V2.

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
npx tsx scripts/train-headless.ts --gens 150 --seed 1337 --label phase3-netv2-s1 --hybrid-assist on --hybrid-mode both --net-v2 on --eval-every 10 --quiet
npx tsx scripts/train-headless.ts --gens 150 --seed 1337 --label strict-s1 --strict-basics on --eval-every 10 --quiet
npx tsx scripts/evaluate.ts --brain reports/checkpoints/phase3-netv2-s1/gen-150.json --matches 200 --seed 20261227 --hybrid-assist on --hybrid-mode both --no-legacy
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

## Phase 3 — `NET_V2` (mặc định tắt; bật bằng `netV2: true` / `--net-v2 on`)

- Mạng lớn hơn, cấu hình được: `resolveNetSizes({ hybridAssist, hybridMode, netV2, netV2Hidden })` trả `[input, ...netV2Hidden, 4]`; mặc định `DEFAULT_NET_V2_HIDDEN = [48, 24]` (trong `src/ai/config.ts`) → `[40, 48, 24, 4]` khi `observe`/`both`, `[33, 48, 24, 4]` khi `override`/`off`. `netV2Hidden` tuỳ chọn: 1..6 lớp ẩn, mỗi lớp số nguyên 1..512 (sai → lỗi tiếng Việt rõ); `Trainer` nhận `netV2Hidden`; tắt `netV2` thì `netV2Hidden` bị bỏ qua.
- Mạng tổng quát (từ Phase 2) đã hỗ trợ nhiều lớp ẩn: `forward`, `clone`, `crossover` (từ chối khác `sizes`), `cloneMutated`, `toJSON/fromJSON` (lưu `sizes`), `instinctBrain(sizes)`; brain NET_V2 lưu/nạp qua cùng storage v3 (kèm `sizes`).
- Tương thích: brain Phase 2 `[40, 24, 4]` và brain NET_V2 `[40, 48, 24, 4]` không chuyển đổi tự động. `adaptBrainToSizes` báo lỗi rõ (nêu cả hai kiến trúc, hướng train lại). Brain NET_V2 33 input vẫn nới 33→40 khi cần (giữ lớp ẩn 48-24). `Trainer.reset` khi resume gặp brain không tương thích → cảnh báo + train lại từ đầu (gen 1, level 0); `Trainer.inject` ném lỗi và không đổi champion.
- `scripts/evaluate.ts` không cần cờ riêng cho NET_V2: brain tự mang `sizes`; `--net-v2 on|off` chỉ là cờ train của `scripts/train-headless.ts`.
- Kết quả đo (200 trận/cặp, seed 20261227, `--hybrid-assist on --hybrid-mode both`, TB 4 seed; chi tiết trong `CHANGELOG.md`): NET_V2 `[40, 48, 24, 4]` **kém hơn rõ** Phase 2 `both` `[40, 24, 4]` — Win% 23.8% vs 33.0%, thắng `instinct` 20.3% vs 28.2%, thắng `chaser` 26.4% vs 32.2%, Kills/M 0.066 vs 0.132, Elo 1653 vs 1695, Passive/M 126.1 vs 59.3, Orbit/M 18.2 vs 10.1. Vì vậy cờ giữ mặc định TẮT; khuyến nghị vẫn là Phase 2 `both` với `[40, 24, 4]`. Seed 1337 kẹt ở Tìm đường (`reports/phase3-eval-netv2-stuck.json`, không tính TB); seed 1338 thay thế.

## Chế độ "Cơ bản khắt khe" — `strictBasics` (mặc định tắt; `--strict-basics on`)

- **Bật/tắt**: `Trainer` nhận `strictBasics` (mặc định `DEFAULT_STRICT_BASICS = false` trong `src/ai/config.ts`); `scripts/train-headless.ts` nhận `--strict-basics on|off`. Trong giao diện: `Train AI` → Hồ sơ AI → chọn **Cơ bản khắt khe** rồi bấm Train — áp dụng cho **mọi hồ sơ**, kể cả hồ sơ đã train tới Chiến trường: bộ não hiện tại được giữ nguyên trọng số và đưa về level 0 Cơ bản khắt khe (generation tiếp tục tăng), rồi đi tiếp Tìm đường → Chiến trường khi đạt. Chế độ được lưu vào hồ sơ (`trainMode`), tiến độ map được lưu (`strictMapIndex`) để resume khi mở lại; chọn **Huấn luyện thường** thì dùng level đã lưu. Tắt cờ → giai đoạn Cơ bản cũ giữ nguyên.
- **Luật giữ như Cơ bản**: xe đứng yên, chỉ xoay nòng để ngắm và bắn bia tĩnh; không sửa `src/game/engine.ts`.
- **Map dựng sẵn 1 đáp án** (`STRICT_BASICS_MAPS`, 6 map xếp dễ → khó): mỗi map không có đường bắn thẳng (`hasLineOfSight = false`), bắt buộc nảy tường 3–8 lần; quét vật lý 720 hướng (0.5°) cho **đúng một dải hướng bắn trúng liên tục**, rộng 1°–5.5° (khoảng cách 347–612px) — không có hướng nào khác trúng, nên bắn xoay 360°/bắn bừa gần như chắc chắn trượt. Kiểm chứng lại bằng `analyzeStrictBasicsMap(i)` (test tự động).
- **Mỗi lượt đúng 5 viên**: `STRICT_BASICS_BULLETS = 5`; bia không chết sau khi trúng; lượt kết thúc khi đã bắn đủ 5 viên và cả 5 viên đã bay xong (hoặc hết trần 900 tick). Mỗi genome chạy **6 bản sao song song** (`BASICS_TRIALS_PER_GENOME`) trên cùng map, mỗi bản sao xuất phát ở góc ngẫu nhiên.
- **Phạt rất nặng để bỏ bắn bừa**: mỗi viên trúng `+200`; mỗi viên trượt (hết tầm, tự bắn trúng mình, hoặc chưa kịp bắn khi hết giờ) `−400`; tự bắn trúng mình phạt thêm `−400`; trúng đủ 5/5 thưởng thêm `+600`. Lượt chỉ được tính đạt (`basicsTrialHits`) khi bắn đủ 5 viên và trúng cả 5.
- **Chỉ qua map khi đủ điều kiện**: một genome phải có **cả 6 bản sao song song đều 5/5** trong cùng episode (`strictMapClears += 1`) thì episode kế tiếp mới sang map tiếp theo; không ai đạt thì giữ nguyên map đó. Hết 6 map thì quay vòng về map 1. Chuyển sang Tìm đường khi `≥ 40%` genome đã qua ít nhất 1 map (`passedBasics` strict).
- **Kiểm thử & đo thử**: `npm run test:hybrid` thêm mục `testStrictBasics` — kiểm 6 map bằng vật lý (không LOS, đúng 1 dải trúng, rộng ≤ 6°, nảy ≥ 1), test brain kịch bản ngắm đúng qua map 1 sau khi cả 6 bản sao 5/5, ngắm sai không qua map và mỗi genome bị phạt ≥ 6×5×400, Cơ bản cũ không đổi khi tắt cờ, resume giữ đúng level 0. Smoke headless `--gens 30 --pop-size 16 --seed 1337 --strict-basics on`: ~1.15 s/gen, chưa qua map 0 trong 30 gen (đúng độ khó khắt khe; fitness top tăng dần từ −71.9k → −50.9k).
- **Lưu ý**: tiến độ map (`strictMapIndex`) và chế độ (`trainMode`) được lưu vào hồ sơ qua `onSave`/`TrainScreen`; mở lại Train với **Cơ bản khắt khe** sẽ resume đúng level + map. `resolveTrainingStart(profile, mode)` quyết định trạng thái bắt đầu: chọn strict lần đầu (hồ sơ đang ở mode combat/level 2) → level 0, map 0, giữ trọng số; đang ở strict → resume level/map; chọn thường → giữ level đã lưu. Map 0 rộng 5.5° và cần cả 6 bản sao 5/5 nên có thể mất nhiều thế hệ mới qua; đây là chủ ý "vô cùng khắt khe". Sửa nhỏ `Trainer.reset`: khi `initialLevel` được truyền rõ (TrainScreen luôn truyền), level 0 được giữ nguyên lúc resume thay vì tự nhảy lên Chiến trường do `generation > 0`.

## Lưu ý khi nâng cấp từ bản cũ (Phase 1+)

Phase 1 (`PATCH_V2`, bật mặc định) thay đổi thang fitness và tăng số episode 3 → 5, thêm phát hiện thụ động, shaping có trần và đối thủ cứng trong combat. Nếu tiếp tục train từ brain đã lưu trong `localStorage` (`mr_thank_ai_brain_v2`) hoặc JSON cũ, nên **train lại từ đầu** hoặc tăng `mutationBase` trong vài thế hệ đầu để quần thể làm quen thang điểm mới. Tắt cờ (`patchV2: false` / `--patch-v2 off`) để tái lập hành vi legacy. Xem chi tiết trong `CHANGELOG.md`.

Phase 2 (`HYBRID_ASSIST`, mặc định tắt) giữ hành vi cũ khi tắt cờ. Khi bật `observe`/`both` (mạng 40 input) hoặc `override` (dùng kỹ năng), brain cũ vẫn nạp được: brain 33 input tự nới 33→40 với trọng số mới = 0 (có cảnh báo, nên train lại từ đầu để mạng học 7 đặc trưng mới). Brain có kiến trúc lớp ẩn khác (ví dụ `NET_V2` `[40, 48, 24, 4]`) sẽ bị từ chối rõ ràng — cần train mới hoặc nạp đúng kiến trúc; `Trainer` khi `resume` gặp brain không tương thích sẽ cảnh báo và quên brain đó để train lại. Xem chi tiết trong `CHANGELOG.md`.

Phase 3 (`NET_V2`, mặc định tắt) thêm mạng lớn hơn cấu hình được (`[input, 48, 24, 4]` hoặc `netV2Hidden` tuỳ chọn) nhưng A/B cho kết quả kém hơn Phase 2 `both`, nên không bật mặc định. Nếu bật `netV2`, phải train mới từ đầu: brain Phase 2 `[40, 24, 4]` không chuyển tự động sang `[40, 48, 24, 4]` (`Trainer.reset` cảnh báo + train lại, `inject` báo lỗi). Brain NET_V2 dùng chung storage v3; muốn quay lại mặc định chỉ cần tắt cờ và nạp brain Phase 2 (brain NET_V2 bị từ chối nếu cấu hình hiện tại là `[40, 24, 4]`).
