import type { BulletState, MazeData, TankState } from '../shared/gameTypes.ts';
import type { Control } from '../game/engine.ts';

export interface BrainData {
  sizes: number[];
  weights: number[];
  generation?: number;
  fitness?: number;
  level?: number;
  version?: number;
  name?: string;
}

export type HybridMode = 'off' | 'override' | 'observe' | 'both';

export interface HybridResolution {
  active: boolean;
  mode: HybridMode;
  observe: boolean;
  override: boolean;
}

export interface HybridSkillOptions {
  hybridAssist?: boolean;
  hybridMode?: string;
}

export interface HybridSkillsSnapshot {
  danger: number;
  dodgeThrottle: number;
  dodgeTurn: number;
  evadeAngle: number;
  evadeSin: number;
  evadeCos: number;
  leadValid: boolean;
  leadLos: boolean;
  leadError: number;
  leadSin: number;
  leadCos: number;
  leadConfidence: number;
  fireSafety: number;
}

export interface DecideContext extends HybridSkillOptions {
  skills?: HybridSkillsSnapshot | null;
  maze?: MazeData;
  tank?: TankState;
  tanks?: TankState[];
  bullets?: BulletState[];
}

export interface PilotOptions {
  evilMode?: boolean;
  hybridAssist?: boolean;
  hybridMode?: string;
}

export declare const BASE_INPUTS: number;
export declare const HYBRID_INPUTS: number;
export declare const SIZES: number[];
export declare const DECISION_TICKS: number;
export declare const STORAGE_KEY: string;
export declare const LEGACY_STORAGE_KEY: string;
export declare const STORAGE_VERSION: number;
export declare const RAY_ANGLES: number[];

export declare class NeuralNet {
  constructor(weights?: ArrayLike<number> | null, sizes?: number[]);
  sizes: number[];
  weights: Float32Array;
  buffers: Float32Array[];
  hidden: Float32Array;
  output: Float32Array;
  score?: number;
  origin?: string;
  originPair?: string;
  forward(input: ArrayLike<number>): Float32Array;
  clone(): NeuralNet;
  cloneMutated(rate?: number, strength?: number): NeuralNet;
  crossover(other: NeuralNet): NeuralNet;
  toJSON(): BrainData;
  static fromJSON(data: string | BrainData): NeuralNet;
}

export declare function normalizeHybridMode(mode?: string | null): HybridMode;
export declare function resolveHybrid(hybridAssist?: boolean, hybridMode?: string): HybridResolution;
export declare function resolveNetSizes(
  options?: HybridSkillOptions & { netV2?: boolean; netV2Hidden?: number[] }
): number[];
export declare function resizeBrainInputs(
  brain: NeuralNet,
  newInputSize: number,
  options?: { warn?: boolean; label?: string }
): NeuralNet;
export declare function adaptBrainToSizes(brain: NeuralNet, targetSizes: number[], label?: string): NeuralNet;
export declare function instinctBrain(sizes?: number[]): NeuralNet;
export declare function loadBest(): { brain: NeuralNet; meta: BrainData } | null;
export declare function saveBest(brain: NeuralNet, info?: Partial<BrainData>): BrainData;
export declare function exportBrain(): string | null;
export declare function importBrain(json: string | BrainData): BrainData;
export declare function clearBest(): void;
export declare function installBrainConsole(): void;
export declare function createHybridSkills(): HybridSkillsSnapshot;
export declare function computeHybridSkills(
  maze: MazeData,
  tank: TankState,
  tanks: TankState[],
  bullets: BulletState[],
  out?: HybridSkillsSnapshot
): HybridSkillsSnapshot;
export declare function observe(
  maze: MazeData,
  tank: TankState,
  tanks: TankState[],
  bullets: BulletState[],
  out?: Float32Array,
  skillsOut?: HybridSkillsSnapshot | null,
  options?: { skipSkills?: boolean } | null
): Float32Array;
export declare function decide(
  brain: NeuralNet,
  inputs: Float32Array,
  prevThrottle?: number,
  context?: DecideContext | null
): Control;
export declare function createPilot(
  brain: NeuralNet,
  options?: PilotOptions
): (maze: MazeData, tank: TankState, tanks: TankState[], bullets: BulletState[]) => Control;
