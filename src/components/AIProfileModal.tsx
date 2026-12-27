import { useRef, useState } from 'react';
import { BarChart3, Brain, Download, Play, Plus, Trash2, Upload, X } from 'lucide-react';
import type { AvatarId, TankColorId } from '../shared/gameTypes.ts';
import { AVATAR_LIST, TANK_COLOR_ORDER, TANK_PALETTES } from '../shared/gameTypes.ts';
import {
  averageAbilityScore,
  createProfile,
  deleteProfile,
  exportProfileJSON,
  importProfileJSON,
  loadProfiles,
  sanitizeAbilities,
  type AIProfile,
  type TrainMode,
} from '../ai/profiles.ts';
import { AbilityProfile } from './AbilityProfile.tsx';
import { PlayerAvatar } from './PlayerAvatar.tsx';

interface AIProfileModalProps {
  onSelectProfile: (profile: AIProfile, mode: TrainMode) => void;
  onClose: () => void;
}

export function AIProfileModal({ onSelectProfile, onClose }: AIProfileModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [profiles, setProfiles] = useState<AIProfile[]>(() => loadProfiles());
  const [tab, setTab] = useState<'list' | 'create'>(() => (loadProfiles().length > 0 ? 'list' : 'create'));
  const [mode, setMode] = useState<TrainMode>('combat');
  const [notice, setNotice] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Create form state
  const [name, setName] = useState('');
  const [avatarId, setAvatarId] = useState<AvatarId>('cyber');
  const [color, setColor] = useState<TankColorId>('cobalt');
  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const profile = createProfile({
      name: name.trim() || `AI ${profiles.length + 1}`,
      avatarId,
      color,
      aggression: 0.5,
      evilMode: false,
    });
    const next = loadProfiles();
    setProfiles(next);
    onSelectProfile(profile, mode);
  };

  const handleDelete = (id: string) => {
    const next = deleteProfile(id);
    setProfiles(next);
    if (next.length === 0) setTab('create');
  };

  const handleExport = (profile: AIProfile) => {
    const json = exportProfileJSON(profile);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-${profile.name.toLowerCase().replace(/\s+/g, '-')}-gen${profile.generation}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice(`Đã xuất ${profile.name}`);
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const profile = importProfileJSON(await file.text());
      setProfiles(loadProfiles());
      setTab('list');
      setNotice(`Đã nhập ${profile.name}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'File lỗi');
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#1C2026]/55 p-3 backdrop-blur-[2px] sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-xl flex-col rounded-2xl bg-[#FAF8F4] p-5 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Brain className="h-5 w-5 text-[#1C2026]" />
            <h2 className="font-display text-xl font-bold text-[#1C2026]">Hồ sơ AI</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-bold text-[#1C2026] shadow-sm hover:bg-[#F3EFE6]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                void handleImport(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[#4B5563] hover:bg-[#EAE5DA]"
              aria-label="Đóng"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="mt-3 grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-[#EAE5DA]/60 p-1">
          <button
            type="button"
            onClick={() => setTab('list')}
            className={`h-9 rounded-lg text-xs font-bold transition-all ${
              tab === 'list' ? 'bg-white text-[#1C2026] shadow-sm' : 'text-[#4B5563]'
            }`}
          >
            Danh sách ({profiles.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('create')}
            className={`inline-flex h-9 items-center justify-center gap-1 rounded-lg text-xs font-bold transition-all ${
              tab === 'create' ? 'bg-white text-[#1C2026] shadow-sm' : 'text-[#4B5563]'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Tạo mới</span>
          </button>
        </div>

        {/* Chọn chế độ huấn luyện */}
        <div className="mt-2.5 grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-[#EAE5DA]/60 p-1">
          <button
            type="button"
            onClick={() => setMode('combat')}
            className={`h-8 rounded-lg text-xs font-bold transition-all ${
              mode === 'combat' ? 'bg-white text-[#1C2026] shadow-sm' : 'text-[#4B5563]'
            }`}
          >
            Huấn luyện thường
          </button>
          <button
            type="button"
            onClick={() => setMode('strict')}
            className={`h-8 rounded-lg text-xs font-bold transition-all ${
              mode === 'strict' ? 'bg-white text-[#1C2026] shadow-sm' : 'text-[#4B5563]'
            }`}
          >
            Cơ bản khắt khe
          </button>
        </div>
        <p className="mt-1.5 shrink-0 text-[11px] leading-snug text-[#6B7280]">
          {mode === 'strict'
            ? 'Cơ bản khắt khe: đưa bộ não hiện tại của hồ sơ (kể cả đã train lâu) vào giai đoạn khắt khe, giữ nguyên trọng số đã học. Map chỉ có 1 hướng bắn trúng, đúng 5 viên/lượt, trượt bị phạt rất nặng; cả 6 bản sao song song trúng 5/5 mới qua map.'
            : 'Huấn luyện tiêu chuẩn: Cơ bản → Tìm đường → Chiến trường.'}
        </p>

        {notice && (
          <p className="mt-2.5 rounded-lg bg-[#1C2026]/85 px-3 py-1.5 text-xs font-medium text-[#FAF8F4]">
            {notice}
          </p>
        )}

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto pr-0.5">
          {tab === 'list' && (
            <div className="space-y-2.5">
              {profiles.length === 0 ? (
                <div className="rounded-2xl bg-[#F0ECE2] p-6 text-center text-sm font-semibold text-[#6B7280]">
                  Chưa có hồ sơ AI
                </div>
              ) : (
                profiles.map((p) => {
                  const abilities = sanitizeAbilities(p.abilities);
                  const avgScore = averageAbilityScore(abilities);
                  const expanded = expandedId === p.id;
                  return (
                    <div
                      key={p.id}
                      className="space-y-2.5 rounded-2xl border border-[#1C2026]/10 bg-white p-3 shadow-sm"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="relative shrink-0">
                            <PlayerAvatar avatarId={p.avatarId} size={44} />
                            <span
                              className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white"
                              style={{ backgroundColor: TANK_PALETTES[p.color].body }}
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-display text-sm font-bold text-[#1C2026] sm:text-base">
                              {p.name}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular text-[11px] font-semibold text-[#6B7280]">
                              <span>Gen {p.generation}</span>
                              <span>Best {Math.round(p.bestFitness)}</span>
                              <span className="text-[#1C2026]">TB {avgScore}/100</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setExpandedId(expanded ? null : p.id)}
                            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                              expanded
                                ? 'bg-[#1C2026] text-white'
                                : 'bg-[#F0ECE2] text-[#1C2026] hover:bg-[#EAE5DA]'
                            }`}
                            aria-label="Hồ sơ năng lực"
                            aria-expanded={expanded}
                            title="Hồ sơ năng lực"
                          >
                            <BarChart3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExport(p)}
                            className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F0ECE2] text-[#1C2026] hover:bg-[#EAE5DA]"
                            aria-label="Export JSON"
                            title="Export JSON"
                          >
                            <Download className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(p.id)}
                            className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F0ECE2] text-[#D93829] hover:bg-[#FEE2E2]"
                            aria-label="Xóa hồ sơ"
                            title="Xóa"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectProfile(p, mode)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#D93829] px-3.5 font-display text-xs font-bold text-white hover:bg-[#B91C1C]"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            <span>Train</span>
                          </button>
                        </div>
                      </div>

                      {expanded ? (
                        <AbilityProfile
                          abilities={abilities}
                          accentColor={TANK_PALETTES[p.color].body}
                        />
                      ) : (
                        <div className="border-t border-[#1C2026]/6 pt-2">
                          <AbilityProfile abilities={abilities} compact />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'create' && (
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="flex items-center gap-3">
                <PlayerAvatar avatarId={avatarId} size={56} className="shrink-0" />
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={32}
                  placeholder={`AI ${profiles.length + 1}`}
                  className="h-11 w-full rounded-xl border border-[#1C2026]/15 bg-white px-3.5 text-sm font-bold text-[#1C2026] outline-none focus:border-[#1C2026]"
                />
              </div>

              <div className="grid grid-cols-6 gap-2">
                {AVATAR_LIST.map((av) => (
                  <button
                    key={av.id}
                    type="button"
                    onClick={() => setAvatarId(av.id)}
                    className={`flex items-center justify-center rounded-xl p-1 transition-all ${
                      avatarId === av.id
                        ? 'bg-[#1C2026]/10 ring-2 ring-[#D93829]'
                        : 'bg-white hover:bg-[#F3EFE6]'
                    }`}
                  >
                    <PlayerAvatar avatarId={av.id} size={40} />
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-2">
                {TANK_COLOR_ORDER.map((cid) => (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => setColor(cid)}
                    className={`h-8 w-8 rounded-full border-2 transition-transform ${
                      color === cid ? 'scale-110 border-[#1C2026]' : 'border-white'
                    }`}
                    style={{ backgroundColor: TANK_PALETTES[cid].body }}
                    aria-label={TANK_PALETTES[cid].label}
                  />
                ))}
              </div>

              <button
                type="submit"
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#D93829] font-display text-base font-bold text-white transition-colors hover:bg-[#B91C1C]"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Tạo &amp; Train</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
