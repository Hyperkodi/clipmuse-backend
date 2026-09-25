/**
 * The only import surface the bot layer is allowed (eslint.config.js enforces
 * it as an allowlist). Everything here is documented in
 * docs/FRONTEND_TELEGRAM_BOT.md §3.
 *
 * Deliberately NOT here: `issueHandoff`: the Telegram bot never mints tokens.
 * scripts/issue-handoff.ts (and a future parent-bot integration) import
 * src/service/handoff.js directly, which the bot's boundary rule forbids.
 */
export { createBotRuntime, createService } from './api.js';
export { ServiceError, type ServiceErrorCode } from './errors.js';
export { planInitialLiquidityForLaunch } from './launchPlanning.js';
export type { AddLiquidityRecommendation } from '../strategy/addLiquidityRecommendation.js';
export type { LpBreakEvenResult, LpBreakEvenVerdict } from '../strategy/lpBreakEven.js';
export type {
  TokenSafetyRefusal,
  TokenSafetyRefusalCategory,
  TokenSafetyResult,
} from '../tokenSafety/index.js';
export type {
  DecisionDetail,
  AdditionalLiquidityAnalysisReport,
  AdditionalLiquidityAnalysisRequest,
  AdditionalLiquidityPoolSelection,
  DevnetStage0ApprovalReceipt,
  DevnetStage0ApprovalRequest,
  DevnetStage0BotPort,
  DevnetStage0BotTenantCapability,
  DevnetStage0ReviewCandidate,
  LpShadowBotRuntime,
  LpShadowService,
  InitialLiquidityPlanningReport,
  InitialLiquidityPlanRequest,
  PoolPreview,
  PoolSummary,
  ReplayReport,
  ReplayVariantResult,
  StatusReport,
  StrategyInfo,
  TenantRef,
  VerdictReport,
  WhyReport,
  WithdrawalReceipt,
} from './types.js';
