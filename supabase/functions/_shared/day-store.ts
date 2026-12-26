import { generateDay, type Ingredient, type MealGenerator, type Progress } from "./day.ts";
import type { Profile } from "./profile.ts";
import { rpc } from "./rpc.ts";
export async function planDay(
  chat: number,
  run: string,
  profile: Profile,
  catalog: Ingredient[],
  generate: MealGenerator,
  used: string[] = [],
  previousProteins: string[] = [],
  previousMain = "",
) {
  const key = { p_chat: chat, p_run: run };
  const previous = await rpc("load_day", key) as (Progress & { revision: number }) | null;
  let revision = previous?.revision ?? 0;
  return generateDay(
    profile,
    catalog,
    generate,
    async (state) => {
      await rpc("save_day", { ...key, p_state: state, p_revision: revision });
      revision++;
    },
    previous ?? undefined,
    used,
    previousProteins,
    previousMain,
  );
}
