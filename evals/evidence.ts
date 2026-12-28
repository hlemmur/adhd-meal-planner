import { mainProtein } from "../supabase/functions/_shared/day.ts";
import { render } from "../supabase/functions/_shared/checklist.ts";
import type { chooseWeek, WeekInput } from "../supabase/functions/_shared/week.ts";

export function scoreProposal(input: WeekInput, plan: ReturnType<typeof chooseWeek>) {
  const state = { version: 1, checked: [], catalog: input.catalog, plan };
  const menu = render(state, "week");
  const shopping = render(state, "shopping");
  const proposal = render(state, "proposal");
  if (
    !menu.length || !shopping.length || proposal.length !== menu.length + shopping.length ||
    proposal.some((message) => !message.text || message.text.length > 4000) ||
    !menu.some((_, index) => proposal[index]?.reply_markup)
  ) throw Error("Invalid proposal delivery");

  const ceilingOre = Math.round(input.profile.budgetSek * 100);
  return {
    store: input.profile.store,
    channel: input.context.channel,
    evaluation: plan.evaluation,
    discovery: plan.discovery,
    exceptions: plan.exceptions,
    proteinExceptions: plan.proteinExceptions,
    proteins: plan.meals.map((day) => day.map((meal) => mainProtein(meal, input.catalog) ?? null)),
    spending: {
      ceilingOre,
      targetOre: plan.evaluation.cart.target,
      spentOre: plan.spentOre,
      cartOre: plan.cartOre,
      reserveOre: Math.max(0, plan.evaluation.cart.actual - plan.evaluation.cart.target),
      remainingOre: plan.remainingOre,
    },
    prices: plan.cart.map((
      { id, amount, ore, packs, bundles, estimated, source, stock, pack },
    ) => ({
      id,
      amount,
      ore,
      packs,
      bundles,
      estimated,
      source,
      stock,
      packSize: pack.packSize,
      unit: pack.unit,
      observedAt: pack.observedAt,
      validTo: pack.validTo,
      fallback: pack.fallback,
      basis: pack.basis,
    })),
    delivery: {
      status: "rendered" as const,
      menuMessages: menu.length,
      shoppingMessages: shopping.length,
    },
  };
}
