# Tank-ai

Game bắn xe tăng + huấn luyện AI bằng giải thuật tiến hoá (GA) trên engine vật lý thật (`src/game/engine.ts`).

## Cấu trúc chính

- `src/game/engine.ts` — lõi vật lý mê cung/xe/đạn (không sửa trong đợt nâng cấp AI).
- `src/ai/brain.js` — mạng nơ-ron nhỏ `33 → 24 → 4`, `observe`/`decide`/`createPilot`, lưu/nạp brain.
- `src/ai/trainer.js` — `Trainer` (3 giai đoạn Cơ bản → Tìm đường → Chiến trường), fitness, chọn lọc, HOF champion.
- `src/ai/config.ts` — cờ & tham số từng phase (`PATCH_V2`, `HYBRID_ASSIST`, `NET_V2`, ...).
- `src/components/TrainScreen.tsx` — màn hình train/battle royale.
- `scripts/train-headless.ts` — train không giao diện, checkpoint & log.
- `scripts/evaluate.ts` (+ `scripts/lib/evalCore.ts`) — benchmark tất định với đối thủ cố định, xuất Elo/bảng ASCII/JSON.

## Chạy nhanh

```bash
npm run lint
npm run build
npx tsx scripts/evaluate.ts --brain reports/checkpoints/base-s1/gen-150.json --matches 200 --no-legacy
npx tsx scripts/train-headless.ts --gens 150 --seed 1337 --label phase1-s1 --patch-v2 on --eval-every 10 --quiet
```

## Lưu ý khi nâng cấp từ bản cũ (Phase 1+)

Phase 1 (`PATCH_V2`, bật mặc định) thay đổi thang fitness và tăng số episode 3 → 5, thêm phát hiện thụ động, shaping có trần và đối thủ cứng trong combat. Nếu tiếp tục train từ brain đã lưu trong `localStorage` (`mr_thank_ai_brain_v2`) hoặc JSON cũ, nên **train lại từ đầu** hoặc tăng `mutationBase` trong vài thế hệ đầu để quần thể làm quen thang điểm mới. Tắt cờ (`patchV2: false` / `--patch-v2 off`) để tái lập hành vi legacy. Xem chi tiết trong `CHANGELOG.md`.
