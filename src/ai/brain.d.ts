import type { BulletState, MazeData, TankState } from '../shared/gameTypes.ts';
import type { Control } from '../game/engine.ts';

export interface BrainData {
  sizes: number[];
  weights: number[];
  generation?: number;
  fitness?: number;
  level?: number;
}

export declare const SIZES: number[];
export declare const DECISION_TICKS: number;
export declare const STORAGE_KEY: string;
export declare const RAY_ANGLES: number[];

export declare class NeuralNet {
  constructor(weights?: ArrayLike<number>);
  weights: Float32Array;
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

export declare function instinctBrain(): NeuralNet;
export declare function loadBest(): { brain: NeuralNet; meta: BrainData } | null;
export declare function saveBest(brain: NeuralNet, info?: Partial<BrainData>): BrainData;
export declare function exportBrain(): string | null;
export declare function importBrain(json: string | BrainData): BrainData;
export declare function clearBest(): void;
export declare function installBrainConsole(): void;
export declare function observe(
  maze: MazeData,
  tank: TankState,
  tanks: TankState[],
  bullets: BulletState[],
  out?: Float32Array
): Float32Array;
export declare function decide(brain: NeuralNet, inputs: Float32Array, prevThrottle?: number): Control;
export declare function createPilot(
  brain: NeuralNet,
  options?: { evilMode?: boolean }
): (maze: MazeData, tank: TankState, tanks: TankState[], bullets: BulletState[]) => Control;
