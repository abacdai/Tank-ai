import type { BulletState, MazeData, TankColorId, TankState } from '../shared/gameTypes.ts';
import type { BrainData, HybridResolution, HybridSkillOptions, HybridSkillsSnapshot, NeuralNet } from './brain.js';
import type { AIAbilityProfile, TraitChampions, TrainHistoryEntry, TrainMode } from './profiles.ts';

export type TrainerStage = 'basics' | 'navigation' | 'combat';

export interface AgentStats {
  shotsFired: number;
  hitsLanded: number;
  aliveTicks: number;
  nearThreats: number;
  nearHits: number;
  distanceMoved: number;
  maxDistFromSpawn: number;
  aimTicks: number;
  aimSamples: number;
  turnAlignedSum: number;
  targetsHit: number;
  wallBumps: number;
  stuckTicks: number;
  spinTicks: number;
  escapes: number;
  cellsVisited: number;
  pathProgress: number;
  goalsReached: number;
  losTicks: number;
  goodShots: number;
  leadShots: number;
  blindShots: number;
  // Thống kê chỉ phục vụ hồ sơ năng lực (không tham gia chọn giống)
  shotScoreSum: number;
  intelGainPx: number;
  intelMovePx: number;
  placementSum: number;
  placementMatches: number;
  stillTicks: number;
  orbitTicks: number;
  passiveTicks: number;
  nearEnemyNoFireTicks: number;
  spamFlips: number;
  basicsTrials: number;
  basicsTrialHits: number;
  strictMapClears: number;
}

export interface PrincipleScores {
  basics: number;
  navigation: number;
  combat: number;
}

export interface Agent {
  id: string;
  brain: NeuralNet;
  isFiller: boolean;
  fitness: number;
  kills: number;
  deaths: number;
  selfHits: number;
  wins: number;
  spamFlips: number;
  stats: AgentStats;
  tank: TankState;
  prevThrottle: number;
  matchKills: number;
  deathTick: number;
  strictBasics: boolean;
  strictCopiesDone: number;
  strictCopiesHit: number;
}

export interface MatchState {
  id: number;
  stage: TrainerStage;
  strict?: boolean;
  mapIndex?: number;
  maze: MazeData;
  tanks: TankState[];
  bullets: BulletState[];
  agents: Agent[];
  aliveCount: number;
  eliminated: Agent[];
  done: boolean;
}

export interface TrainerSavePayload {
  brain: BrainData;
  abilities?: AIAbilityProfile;
  traitChampions?: TraitChampions;
  generation: number;
  bestFitness: number;
  level: number;
  strictMapIndex: number;
  entry: TrainHistoryEntry;
}

export declare const POP_SIZE: number;
export declare const GROUP_SIZE: number;
export declare const EPISODES: number;
export declare const EPISODE_TICKS: number;
export interface StrictBasicsMapDef {
  sc: number;
  sr: number;
  tc: number;
  tr: number;
  h: string[];
  v: string[];
}

export interface StrictBasicsMapAnalysis {
  index: number;
  los: boolean;
  runs: number;
  hitCount: number;
  widthDeg: number;
  bouncesMin: number;
  bouncesMax: number;
  solutionAngle: number | null;
}

export declare const STAGES: TrainerStage[];
export declare const LEVEL_NAMES: string[];
export declare const STRICT_BASICS_BULLETS: number;
export declare const STRICT_BASICS_MAPS: StrictBasicsMapDef[];
export declare function getStrictBasicsMap(index: number): {
  index: number;
  tier: number;
  strict: boolean;
  maze: MazeData;
  x: number;
  y: number;
  tx: number;
  ty: number;
  clusters: unknown[];
};
export declare function analyzeStrictBasicsMap(index: number): StrictBasicsMapAnalysis;
export declare const TRAIN_MODE_LABELS: Record<TrainMode, string>;
export declare const TRAIT_BOARDS: Record<string, (a: Agent) => number>;
export declare const CROSSOVER_PAIRS: Array<[string, string]>;

export declare function scorePrinciples(a: Agent): PrincipleScores;
export declare function computeAbilityProfile(agents: Agent | Agent[], level?: number): AIAbilityProfile;

export declare function personalityFromAggression(): {
  elites: number;
  killScale: number;
  deathPenalty: number;
  selfHitPenalty: number;
  mutationBase: number;
  bigMutProb: number;
  bigMutStrength: number;
  crossoverRate: number;
  randomNew: number;
};

export declare function validateTournament(
  candidates: NeuralNet[],
  options?: HybridSkillOptions & { netSizes?: number[] }
): {
  winnerIdx: number;
  wins: number[];
  maxPossible: number;
};

export declare class Trainer {
  constructor(options?: {
    popSize?: number;
    resume?: boolean;
    instinct?: boolean;
    profileName?: string;
    color?: TankColorId;
    initialBrain?: NeuralNet | null;
    initialGeneration?: number;
    initialLevel?: number;
    initialStrictMapIndex?: number;
    initialAbilities?: AIAbilityProfile | null;
    initialTraitChampions?: TraitChampions | null;
    onSave?: ((payload: TrainerSavePayload) => void) | null;
    patchV2?: boolean;
    episodes?: number;
    hybridAssist?: boolean;
    hybridMode?: string;
    netV2?: boolean;
    netV2Hidden?: number[] | null;
    strictBasics?: boolean;
  });
  popSize: number;
  fps: number;
  mode: TrainMode;
  generation: number;
  episode: number;
  tick: number;
  level: number;
  patchV2: boolean;
  episodes: number;
  hybridAssist: boolean;
  hybridMode: string;
  netV2: boolean;
  netV2Hidden: number[] | null;
  strictBasics: boolean;
  strictMapIndex: number;
  readonly strictMapCount: number;
  hybrid: HybridResolution;
  netSizes: number[];
  inputs: Float32Array;
  skills: HybridSkillsSnapshot;
  hardInstinct: NeuralNet | null;
  hof: NeuralNet[];
  readonly stage: TrainerStage;
  readonly stageEpisodeTicks: number;
  lastBest: number;
  lastAvg: number;
  lastPassRate: number;
  lastPrinciples: PrincipleScores;
  lastAbilities: AIAbilityProfile;
  lastTraitCrossTotal: number;
  lastTraitCrossInTop8: number;
  lastMetrics: {
    killRate: number;
    winRate: number;
    traitCrossInTop8: number;
    traitCrossTotal: number;
  };
  traitChampions: TraitChampions;
  champion: NeuralNet | null;
  maze: MazeData;
  matches: MatchState[];
  agents: Agent[];
  focusMatchIndex: number;
  readonly aliveCount: number;
  readonly activeMatches: number;
  setMode(mode?: TrainMode): void;
  setFocusMatch(index: number): void;
  getFocusMatch(): MatchState | null;
  update(): boolean;
  leaders(k: number): Agent[];
  leadersFor(subMode: string, k: number): Agent[];
  getHardInstinctBrain(): NeuralNet;
  inject(brain: NeuralNet): NeuralNet;
  reset(resume: boolean, instinct?: boolean, opts?: { keepInitial?: boolean }): void;
}
