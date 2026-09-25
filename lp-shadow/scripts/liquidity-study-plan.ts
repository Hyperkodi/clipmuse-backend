import {
  LIQUIDITY_STUDY_COHORTS,
  LIQUIDITY_STUDY_DESIGN,
  chronologicalSplitCounts,
  proportionMarginOfError,
  requiredProportionSample,
} from '../src/strategy/liquidityStudyDesign.js';

const splits = chronologicalSplitCounts(LIQUIDITY_STUDY_DESIGN.qualifiedTokenTarget);
const output = {
  ...LIQUIDITY_STUDY_DESIGN,
  cohorts: LIQUIDITY_STUDY_COHORTS.map((name) => ({
    name,
    target: LIQUIDITY_STUDY_DESIGN.qualifiedPerCohort,
    conservative95PctMarginOfError:
      proportionMarginOfError(LIQUIDITY_STUDY_DESIGN.qualifiedPerCohort),
  })),
  overallConservative95PctMarginOfError:
    proportionMarginOfError(LIQUIDITY_STUDY_DESIGN.qualifiedTokenTarget),
  minimumForThreePctMargin: requiredProportionSample(0.03),
  chronologicalSplits: splits,
};

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
} else {
  process.stdout.write('LP bot liquidity study design\n\n');
  process.stdout.write(`Discover approximately ${output.rawDiscoveryTarget.toLocaleString()} raw pools over ${output.discoveryLookbackDays} days.\n`);
  process.stdout.write(`Retain ${output.qualifiedTokenTarget.toLocaleString()} qualified, distinct token launches.\n`);
  process.stdout.write(`Overall conservative 95% margin: ±${(output.overallConservative95PctMarginOfError * 100).toFixed(2)}%.\n`);
  process.stdout.write(`Cochran minimum for ±3%: ${output.minimumForThreePctMargin.toLocaleString()} observations.\n\n`);
  for (const cohort of output.cohorts) {
    process.stdout.write(`- ${cohort.name}: ${cohort.target} tokens (±${(cohort.conservative95PctMarginOfError * 100).toFixed(2)}%)\n`);
  }
  process.stdout.write(`\nChronological split: ${splits.training} training / ${splits.validation} validation / ${splits.holdout} untouched holdout.\n`);
  process.stdout.write(`Observation checkpoints: ${output.observationHours.join(', ')} hours after launch.\n`);
}
