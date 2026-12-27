import { Check, X } from 'lucide-react';
import { TANK_SKINS, type TankSkinId } from '../shared/gameTypes.ts';

interface SkinShopModalProps {
  selectedSkin: TankSkinId;
  onSelectSkin: (skin: TankSkinId) => void;
  onClose: () => void;
}

export function SkinShopModal({ selectedSkin, onSelectSkin, onClose }: SkinShopModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C2026]/55 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#FAF8F4] p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-[#1C2026]">Kho xe</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[#6B7280] hover:bg-[#EAE5DA]"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-3 grid max-h-[60dvh] grid-cols-2 gap-2 overflow-y-auto">
          {TANK_SKINS.slice(0, 8).map((skin) => {
            const active = skin.id === selectedSkin;
            return (
              <button
                key={skin.id}
                type="button"
                onClick={() => onSelectSkin(skin.id)}
                className={`flex items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-bold ${
                  active ? 'bg-[#1C2026] text-white' : 'bg-white text-[#1C2026] hover:bg-[#F3EFE6]'
                }`}
              >
                <span className="truncate">{skin.name}</span>
                {active && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
