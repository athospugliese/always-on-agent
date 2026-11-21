import { costOf, type ModelPrice } from './model-pricing.core';
import { sumUsage, type ModelCallUsage, type RunUsageTotals } from './usage.core';

export class RunMeter {
  private calls: ReadonlyArray<ModelCallUsage> = [];

  constructor(
    readonly model: string,
    private readonly price: ModelPrice,
  ) {}

  record(usage: ModelCallUsage): void {
    this.calls = [...this.calls, usage];
  }

  totals(): RunUsageTotals {
    return sumUsage(this.calls);
  }

  costUsd(): number {
    return costOf(this.price, this.totals());
  }
}
